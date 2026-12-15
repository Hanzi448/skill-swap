import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { sessionCreate, sessionAction, rescheduleCreate, rescheduleAction } from "../../validation/session";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { actOnReschedule, actOnSession, createScheduledSession, requestReschedule, SessionError, sessionSelect } from "./service";

type Deps = { db: PrismaClient; secret: string; appUrl: string };
type Route = "collection" | "detail" | "actions" | "reschedules" | "reschedule-actions";
const headers = { "Cache-Control": "no-store" };
const failure = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const success = (data: unknown, status = 200) => Response.json({ data }, { status, headers });
const invalid = () => failure(400, "INVALID_INPUT", "Invalid request.");
const missing = () => failure(404, "NOT_FOUND", "The session was not found.");

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, value = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 32_768) { await reader.cancel(); return null; }
      value += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createSessionHandler(route: Route, deps: Deps) {
  return async (request: Request, id?: string, requestId?: string): Promise<Response> => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return failure(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return failure(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return failure(403, "FORBIDDEN", "Email verification is required.");
      if (route === "collection" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit", "from", "to"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.extend({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }).strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        const { page, limit, from, to } = parsed.data;
        if (!!from !== !!to || (from && to && new Date(from) >= new Date(to))) return invalid();
        const where = { OR: [{ memberAId: actor.id }, { memberBId: actor.id }], ...(from && to ? { startAt: { gte: new Date(from), lt: new Date(to) } } : {}) };
        const [items, total] = await deps.db.$transaction([
          deps.db.session.findMany({ where, select: sessionSelect, orderBy: [{ startAt: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.session.count({ where }),
        ]);
        return Response.json({ data: items, meta: { page, limit, total } }, { headers });
      }
      if (route === "collection" && request.method === "POST") {
        const parsed = sessionCreate.safeParse(await body(request));
        return parsed.success ? success(await createScheduledSession(deps.db, actor.id, parsed.data), 201) : invalid();
      }
      if (!id || !z.uuid().safeParse(id).success) return missing();
      if (route === "detail" && request.method === "GET") {
        const item = await deps.db.session.findFirst({ where: { id, OR: [{ memberAId: actor.id }, { memberBId: actor.id }] }, select: sessionSelect });
        return item ? success(item) : missing();
      }
      if (route === "actions" && request.method === "POST") {
        const parsed = sessionAction.safeParse(await body(request));
        return parsed.success ? success(await actOnSession(deps.db, actor.id, id, parsed.data)) : invalid();
      }
      if (route === "reschedules" && request.method === "POST") {
        const parsed = rescheduleCreate.safeParse(await body(request));
        return parsed.success ? success(await requestReschedule(deps.db, actor.id, id, parsed.data), 201) : invalid();
      }
      if (route === "reschedule-actions" && request.method === "POST") {
        if (!requestId || !z.uuid().safeParse(requestId).success) return missing();
        const parsed = rescheduleAction.safeParse(await body(request));
        return parsed.success ? success(await actOnReschedule(deps.db, actor.id, id, requestId, parsed.data)) : invalid();
      }
      return failure(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch (error) {
      if (error instanceof SessionError) {
        if (error.kind === "NOT_FOUND") return missing();
        if (error.kind === "UNAVAILABLE") return failure(409, "UNAVAILABLE", "The time is outside a participant's current availability.");
        if (error.kind === "CLASH") return failure(409, "CLASH", "The time overlaps a confirmed session.");
        return failure(409, "CONFLICT", "The session is no longer available for this action. Reload and try again.");
      }
      return failure(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
