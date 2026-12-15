import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { authenticateRequest } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";

type Deps = { db: PrismaClient; secret: string; appUrl: string };
type Route = "collection" | "item" | "read-all" | "preferences";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");
const success = (data: unknown) => Response.json({ data }, { headers });
const preferenceInput = z.strictObject({ reminderEmail: z.boolean().optional(), reviewEmail: z.boolean().optional() }).refine((v) => Object.keys(v).length > 0);
async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 4096) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}
export function createNotificationHandler(route: Route, deps: Deps) {
  return async (request: Request, id?: string) => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (route === "collection" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        const { page, limit } = parsed.data, where = { memberId: actor.id };
        const [items, total, unread] = await deps.db.$transaction([
          deps.db.notification.findMany({ where, select: { id: true, type: true, message: true, entityId: true, readAt: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.notification.count({ where }), deps.db.notification.count({ where: { ...where, readAt: null } }),
        ]);
        return Response.json({ data: items, meta: { page, limit, total, unread } }, { headers });
      }
      if (route === "item" && request.method === "PATCH") {
        if (!id || !z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND", "Notification not found.");
        const parsed = z.strictObject({ read: z.boolean() }).safeParse(await body(request));
        if (!parsed.success) return invalid();
        const updated = await deps.db.notification.updateMany({ where: { id, memberId: actor.id }, data: { readAt: parsed.data.read ? new Date() : null } });
        return updated.count ? success({ read: parsed.data.read }) : fail(404, "NOT_FOUND", "Notification not found.");
      }
      if (route === "read-all" && request.method === "POST") {
        const updated = await deps.db.notification.updateMany({ where: { memberId: actor.id, readAt: null }, data: { readAt: new Date() } });
        return success({ updated: updated.count });
      }
      if (route === "preferences" && request.method === "GET") {
        const preference = await deps.db.notificationPreference.findUnique({ where: { memberId: actor.id }, select: { reminderEmail: true, reviewEmail: true } });
        return success(preference ?? { reminderEmail: true, reviewEmail: true });
      }
      if (route === "preferences" && request.method === "PATCH") {
        const parsed = preferenceInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        return success(await deps.db.notificationPreference.upsert({ where: { memberId: actor.id }, create: { memberId: actor.id, ...parsed.data }, update: parsed.data, select: { reminderEmail: true, reviewEmail: true } }));
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
