import "server-only";

import type { PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { queueMediaDeletion } from "../media/cleanup";
import { mediaUrl } from "../media/handler";
import { availabilityInput, memberSkillInput, normalizeAvailability, portfolioInput, portfolioPatchInput, profileInput, skillRequestInput } from "../../validation/profile";

type Action = "profile" | "skills" | "skill" | "portfolio" | "portfolio-item" | "availability" | "catalog-skills" | "categories" | "request-skill";
type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");
const missing = () => fail(404, "NOT_FOUND", "The item was not found.");
const success = (data: unknown, status = 200) => Response.json({ data }, { status, headers });
const portfolioDto = (item: { imageKey: string | null; id: string; title: string; description: string; link: string }) => {
  const { imageKey, ...rest } = item;
  return { ...rest, imageUrl: mediaUrl(imageKey, process.env.CLOUDINARY_CLOUD_NAME) };
};

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32_768) { await reader.cancel(); return null; }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

function pageParams(request: Request) {
  const params = new URL(request.url).searchParams;
  const pageText = params.get("page") ?? "1", limitText = params.get("limit") ?? "20";
  if (!/^\d+$/.test(pageText) || !/^\d+$/.test(limitText)) return null;
  const page = Number(pageText), limit = Number(limitText);
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 && Number.isSafeInteger(limit) && limit > 0 && limit <= 100 ? { page, limit } : null;
}

/** Actor and ownership are derived on the server; private responses are never cached. */
export function createProfileHandler(action: Action, deps: Dependencies) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      const method = request.method;
      const publicRead = method === "GET" && (action === "catalog-skills" || action === "categories");
      if (publicRead) {
        const pagination = pageParams(request);
        if (!pagination) return invalid();
        const { page, limit } = pagination;
        if (action === "categories") {
          const [data, total] = await deps.db.$transaction([
            deps.db.skillCategory.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
            deps.db.skillCategory.count({ where: { active: true } }),
          ]);
          return Response.json({ data, meta: { page, limit, total } }, { headers });
        }
        const where = { status: "APPROVED" as const, category: { active: true } };
        const [data, total] = await deps.db.$transaction([
          deps.db.skill.findMany({ where, select: { id: true, name: true, categoryId: true }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.skill.count({ where }),
        ]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }

      if (method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (action === "request-skill" && !isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      const memberId = actor.id;
      if (action === "profile" && method === "PATCH") {
        const parsed = profileInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        const data = await deps.db.member.update({ where: { id: memberId }, data: parsed.data, select: { id: true, email: true, name: true, bio: true, timezone: true, location: true, remoteOk: true, onsiteOk: true, role: true, verifiedAt: true, avatarKey: true } });
        const { avatarKey, ...account } = data;
        return success({ ...account, avatarUrl: mediaUrl(avatarKey, process.env.CLOUDINARY_CLOUD_NAME) });
      }
      if (action === "skills" && method === "GET") {
        const pagination = pageParams(request);
        if (!pagination) return invalid();
        const { page, limit } = pagination;
        const [data, total] = await deps.db.$transaction([
          deps.db.memberSkill.findMany({ where: { memberId }, select: { id: true, kind: true, proficiency: true, skill: { select: { id: true, name: true, status: true, category: { select: { id: true, name: true, active: true } } } } }, orderBy: [{ kind: "asc" }, { createdAt: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.memberSkill.count({ where: { memberId } }),
        ]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      if (action === "skills" && method === "POST") {
        const parsed = memberSkillInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        const skill = await deps.db.skill.findFirst({ where: { id: parsed.data.skillId, status: "APPROVED", category: { active: true } }, select: { id: true } });
        if (!skill) return missing();
        const { skillId, kind, proficiency } = parsed.data;
        const item = await deps.db.memberSkill.upsert({ where: { memberId_skillId_kind: { memberId, skillId, kind } }, create: { memberId, skillId, kind, proficiency }, update: { proficiency }, select: { id: true, kind: true, proficiency: true, skill: { select: { id: true, name: true, status: true, category: { select: { id: true, name: true, active: true } } } } } });
        return success(item);
      }
      if (action === "skill" && method === "DELETE") {
        if (!id) return missing();
        const removed = await deps.db.memberSkill.deleteMany({ where: { id, memberId } });
        return removed.count ? new Response(null, { status: 204, headers }) : missing();
      }
      if (action === "portfolio" && method === "GET") {
        const pagination = pageParams(request);
        if (!pagination) return invalid();
        const { page, limit } = pagination;
        const [data, total] = await deps.db.$transaction([
          deps.db.portfolioItem.findMany({ where: { memberId }, select: { id: true, title: true, description: true, link: true, imageKey: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.portfolioItem.count({ where: { memberId } }),
        ]);
        return Response.json({ data: data.map(portfolioDto), meta: { page, limit, total } }, { headers });
      }
      if (action === "portfolio" && method === "POST") {
        const parsed = portfolioInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        return success(portfolioDto(await deps.db.portfolioItem.create({ data: { ...parsed.data, memberId }, select: { id: true, title: true, description: true, link: true, imageKey: true } })), 201);
      }
      if (action === "portfolio-item" && method === "PATCH") {
        const parsed = portfolioPatchInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        if (!id) return missing();
        const updated = await deps.db.portfolioItem.updateMany({ where: { id, memberId }, data: parsed.data });
        if (!updated.count) return missing();
        const item = await deps.db.portfolioItem.findFirst({ where: { id, memberId }, select: { id: true, title: true, description: true, link: true, imageKey: true } });
        return item ? success(portfolioDto(item)) : missing();
      }
      if (action === "portfolio-item" && method === "DELETE") {
        if (!id) return missing();
        const removed = await deps.db.$transaction(async (tx) => {
          await lockMember(tx, memberId);
          const item = await tx.portfolioItem.findFirst({ where: { id, memberId }, select: { imageKey: true } });
          if (!item) return false;
          await queueMediaDeletion(tx, item.imageKey, memberId);
          await tx.portfolioItem.delete({ where: { id } });
          return true;
        });
        return removed ? new Response(null, { status: 204, headers }) : missing();
      }
      if (action === "availability" && method === "GET") {
        return success(await deps.db.availability.findMany({ where: { memberId }, select: { weekday: true, startMinute: true, endMinute: true }, orderBy: [{ weekday: "asc" }, { startMinute: "asc" }] }));
      }
      if (action === "availability" && method === "PUT") {
        const parsed = availabilityInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        const slots = normalizeAvailability(parsed.data.slots);
        await deps.db.$transaction(async (tx) => {
          await lockMember(tx, memberId);
          await tx.availability.deleteMany({ where: { memberId } });
          if (slots.length) await tx.availability.createMany({ data: slots.map((slot) => ({ ...slot, memberId })) });
        });
        return success(slots);
      }
      if (action === "request-skill" && method === "POST") {
        const parsed = skillRequestInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        const category = await deps.db.skillCategory.findFirst({ where: { id: parsed.data.categoryId, active: true }, select: { id: true } });
        if (!category) return missing();
        const name = parsed.data.name.toLocaleLowerCase("en-US");
        try {
          const item = await deps.db.skill.create({ data: { name, categoryId: category.id, requestedById: memberId, status: "PENDING" }, select: { id: true, name: true, status: true, categoryId: true } });
          return success(item, 201);
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "P2002") return fail(409, "CONFLICT", "This skill already exists or has been requested.");
          throw error;
        }
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
