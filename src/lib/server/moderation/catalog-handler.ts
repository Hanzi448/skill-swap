import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
type Route = "category-create" | "category-edit" | "skill-action";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const name = z.string().trim().min(1).max(120).refine((value) => !/[<>]/.test(value));
const create = z.strictObject({ name });
const edit = z.strictObject({ name: name.optional(), active: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0);
const skill = z.strictObject({ action: z.enum(["APPROVE", "REJECT"]), reason: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)) });
async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try { for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 16_384) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); } return JSON.parse(text + decoder.decode()); }
  catch { return null; } finally { reader.releaseLock(); }
}

export function createCatalogModerationHandler(route: Route, deps: Dependencies) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (route !== "category-create" && (!id || !z.uuid().safeParse(id).success)) return fail(404, "NOT_FOUND", "Item not found.");
      const raw = await body(request), categoryInput = route === "category-create" ? create.safeParse(raw) : edit.safeParse(raw), skillInput = skill.safeParse(raw);
      if (route === "skill-action" ? !skillInput.success : !categoryInput.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const result = await deps.db.$transaction(async (tx) => {
        await lockMember(tx, actor.id);
        const current = await tx.member.findUnique({ where: { id: actor.id }, select: { role: true, status: true, verifiedAt: true } });
        if (current?.role !== "ADMIN" || current.status !== "ACTIVE" || !current.verifiedAt) return "FORBIDDEN" as const;
        if (route === "skill-action" && skillInput.success && id) {
          const status = skillInput.data.action === "APPROVE" ? "APPROVED" : "REJECTED";
          const changed = await tx.skill.updateMany({ where: { id, status: "PENDING" }, data: { status } });
          if (!changed.count) return await tx.skill.findUnique({ where: { id }, select: { id: true } }) ? "CONFLICT" as const : "NOT_FOUND" as const;
          await tx.auditLog.create({ data: { actorId: actor.id, action: `SKILL_${status}`, targetType: "SKILL", targetId: id, reason: skillInput.data.reason, metadata: {} } });
          return { id, status };
        }
        if (!categoryInput.success) return "CONFLICT" as const;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(728239183)::text`;
        if (categoryInput.data.name && await tx.skillCategory.findFirst({ where: { name: { equals: categoryInput.data.name, mode: "insensitive" }, ...(id && { id: { not: id } }) }, select: { id: true } })) return "CONFLICT" as const;
        if (route === "category-create" && categoryInput.data.name) {
          const item = await tx.skillCategory.create({ data: { name: categoryInput.data.name }, select: { id: true, name: true, active: true } });
          await tx.auditLog.create({ data: { actorId: actor.id, action: "CATEGORY_CREATED", targetType: "CATEGORY", targetId: item.id, reason: "Category created", metadata: { name: item.name } } });
          return item;
        }
        if (!id || !await tx.skillCategory.findUnique({ where: { id }, select: { id: true } })) return "NOT_FOUND" as const;
        const item = await tx.skillCategory.update({ where: { id }, data: categoryInput.data, select: { id: true, name: true, active: true } });
        await tx.auditLog.create({ data: { actorId: actor.id, action: "CATEGORY_UPDATED", targetType: "CATEGORY", targetId: id, reason: "Category updated", metadata: categoryInput.data } });
        return item;
      });
      if (result === "FORBIDDEN") return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (result === "NOT_FOUND") return fail(404, "NOT_FOUND", "Item not found.");
      if (result === "CONFLICT") return fail(409, "CONFLICT", "The item changed or already exists.");
      return Response.json({ data: result }, { status: route === "category-create" ? 201 : 200, headers });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") return fail(409, "CONFLICT", "The item already exists.");
      return fail(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
