import "server-only";

import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { paginationInput, postInput, postPatchInput } from "../../validation/marketplace";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { queueMediaDeletion } from "../media/cleanup";
import { mediaUrl } from "../media/handler";
import { availabilityFields, availableMemberIds, validAvailability } from "./availability-search";

type Action = "posts" | "post" | "close" | "own-posts" | "bookmarks" | "bookmark";
type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");
const missing = () => fail(404, "NOT_FOUND", "The item was not found.");
const success = (data: unknown, status = 200) => Response.json({ data }, { status, headers });
const postSelect = {
  id: true, kind: true, title: true, scope: true, durationMinutes: true, mode: true, location: true, status: true,
  expiresAt: true, createdAt: true, updatedAt: true, imageKey: true,
  member: { select: { id: true, name: true } },
  skill: { select: { id: true, name: true, category: { select: { id: true, name: true } } } },
} satisfies Prisma.ServicePostSelect;
const postDto = <T extends { imageKey: string | null }>(post: T) => {
  const { imageKey, ...rest } = post;
  return { ...rest, imageUrl: mediaUrl(imageKey, process.env.CLOUDINARY_CLOUD_NAME) };
};
const visible = (now: Date): Prisma.ServicePostWhereInput => ({
  status: "OPEN", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], member: { status: "ACTIVE" },
});
const listInput = paginationInput.extend({
  q: z.string().trim().max(120).optional(), skillId: z.uuid().optional(), categoryId: z.uuid().optional(),
  mode: z.enum(["REMOTE", "ONSITE"]).optional(), kind: z.enum(["OFFER", "REQUEST"]).optional(), location: z.string().trim().max(255).optional(),
  ...availabilityFields,
}).strict();

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, body = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32_768) { await reader.cancel(); return null; }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

function query(request: Request) {
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) return null;
  const parsed = listInput.safeParse(Object.fromEntries(params));
  return parsed.success ? parsed.data : null;
}

export function createMarketplaceHandler(action: Action, deps: Dependencies) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      const method = request.method, now = new Date();
      if (action === "posts" && method === "GET") {
        const params = query(request);
        if (!params || !validAvailability(params)) return invalid();
        const { page, limit, q, skillId, categoryId, mode, kind, location } = params;
        const available = await availableMemberIds(deps.db, params);
        const where: Prisma.ServicePostWhereInput = {
          AND: [visible(now), ...(q ? [{ OR: [{ title: { contains: q, mode: "insensitive" as const } }, { scope: { contains: q, mode: "insensitive" as const } }, { skill: { name: { contains: q, mode: "insensitive" as const } } }] }] : [])],
          ...(skillId && { skillId }), ...(categoryId && { skill: { categoryId } }), ...(mode && { mode }), ...(kind && { kind }), ...(location && { location: { contains: location, mode: "insensitive" } }), ...(available && { memberId: { in: available } }),
        };
        const [data, total] = await deps.db.$transaction([
          deps.db.servicePost.findMany({ where, select: postSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.servicePost.count({ where }),
        ]);
        return Response.json({ data: data.map(postDto), meta: { page, limit, total } }, { headers });
      }
      if (action === "post" && method === "GET") {
        if (!id || !z.uuid().safeParse(id).success) return missing();
        const data = await deps.db.servicePost.findFirst({ where: { id, ...visible(now) }, select: postSelect });
        return data ? success(postDto(data)) : missing();
      }
      if (method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      const memberId = actor.id;
      if (action === "own-posts" && method === "GET") {
        const params = query(request);
        if (!params || Object.keys(params).some((key) => key !== "page" && key !== "limit")) return invalid();
        const { page, limit } = params, where = { memberId, status: { not: "DELETED" as const } };
        const [data, total] = await deps.db.$transaction([
          deps.db.servicePost.findMany({ where, select: postSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.servicePost.count({ where }),
        ]);
        return Response.json({ data: data.map(postDto), meta: { page, limit, total } }, { headers });
      }
      if (action === "posts" && method === "POST") {
        const parsed = postInput.safeParse(await readBody(request));
        if (!parsed.success) return invalid();
        const skill = await deps.db.skill.findFirst({ where: { id: parsed.data.skillId, status: "APPROVED", category: { active: true } }, select: { id: true } });
        if (!skill) return missing();
        return success(postDto(await deps.db.servicePost.create({ data: { ...parsed.data, memberId }, select: postSelect })), 201);
      }
      if (action === "post" && method === "PATCH") {
        if (!id || !z.uuid().safeParse(id).success) return missing();
        const parsed = postPatchInput.safeParse(await readBody(request));
        if (!parsed.success) return invalid();
        const existing = await deps.db.servicePost.findFirst({ where: { id, memberId, status: "OPEN" } });
        if (!existing) return missing();
        const merged = postInput.safeParse({
          skillId: parsed.data.skillId ?? existing.skillId, kind: parsed.data.kind ?? existing.kind,
          title: parsed.data.title ?? existing.title, scope: parsed.data.scope ?? existing.scope,
          durationMinutes: parsed.data.durationMinutes ?? existing.durationMinutes, mode: parsed.data.mode ?? existing.mode,
          location: parsed.data.location === undefined ? existing.location : parsed.data.location,
          expiresAt: parsed.data.expiresAt === undefined ? existing.expiresAt?.toISOString() ?? null : parsed.data.expiresAt?.toISOString() ?? null,
        });
        if (!merged.success) return invalid();
        const skill = await deps.db.skill.findFirst({ where: { id: merged.data.skillId, status: "APPROVED", category: { active: true } }, select: { id: true } });
        if (!skill) return missing();
        const updated = await deps.db.servicePost.updateMany({ where: { id, memberId, status: "OPEN", updatedAt: existing.updatedAt }, data: merged.data });
        if (!updated.count) return fail(409, "CONFLICT", "The post changed. Reload and try again.");
        const data = await deps.db.servicePost.findFirst({ where: { id, memberId }, select: postSelect });
        return data ? success(postDto(data)) : missing();
      }
      if ((action === "post" && method === "DELETE") || (action === "close" && method === "POST")) {
        if (!id || !z.uuid().safeParse(id).success) return missing();
        const changed = await deps.db.$transaction(async (tx) => {
          await lockMember(tx, memberId);
          const post = await tx.servicePost.findFirst({ where: { id, memberId, status: action === "close" ? "OPEN" : { in: ["OPEN", "CLOSED"] } }, select: { imageKey: true } });
          if (!post) return false;
          if (action === "post") await queueMediaDeletion(tx, post.imageKey, memberId);
          const result = await tx.servicePost.updateMany({ where: { id, memberId, status: action === "close" ? "OPEN" : { in: ["OPEN", "CLOSED"] } }, data: { status: action === "close" ? "CLOSED" : "DELETED", ...(action === "post" && { imageKey: null }) } });
          if (!result.count) throw new Error("Post changed during deletion");
          return true;
        });
        if (!changed) return missing();
        if (action === "close") {
          const data = await deps.db.servicePost.findFirst({ where: { id, memberId }, select: postSelect });
          return data ? success(postDto(data)) : missing();
        }
        return new Response(null, { status: 204, headers });
      }
      if (action === "bookmarks" && method === "GET") {
        const params = query(request);
        if (!params || Object.keys(params).some((key) => key !== "page" && key !== "limit")) return invalid();
        const { page, limit } = params, where = { memberId, post: visible(now) };
        const [items, total] = await deps.db.$transaction([
          deps.db.bookmark.findMany({ where, select: { post: { select: postSelect } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.bookmark.count({ where }),
        ]);
        return Response.json({ data: items.map((item) => postDto(item.post)), meta: { page, limit, total } }, { headers });
      }
      if (action === "bookmark" && (method === "PUT" || method === "DELETE")) {
        if (!id || !z.uuid().safeParse(id).success) return missing();
        if (method === "DELETE") {
          await deps.db.bookmark.deleteMany({ where: { memberId, postId: id } });
          return new Response(null, { status: 204, headers });
        }
        const post = await deps.db.servicePost.findFirst({ where: { id, ...visible(now) }, select: { id: true } });
        if (!post) return missing();
        await deps.db.bookmark.upsert({ where: { memberId_postId: { memberId, postId: id } }, create: { memberId, postId: id }, update: {} });
        return new Response(null, { status: 204, headers });
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
