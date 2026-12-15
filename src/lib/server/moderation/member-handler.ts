import "server-only";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { retryTransaction } from "../sessions/service";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const actionInput = z.strictObject({ action: z.enum(["SUSPEND", "REACTIVATE"]), reason: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)), until: z.iso.datetime({ offset: true }).optional() }).refine((value) => value.action === "SUSPEND" || value.until === undefined);

/** Serialize the last-admin check and acquire member locks in a shared order. */
export async function lockModerationMembers(tx: Prisma.TransactionClient, actorId: string, targetId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(728239182)::text`;
  for (const memberId of [...new Set([actorId, targetId])].sort()) await lockMember(tx, memberId);
}

/** Caller holds the moderation member locks and has rechecked the administrator. */
export async function applyMemberModeration(tx: Prisma.TransactionClient, actorId: string, id: string, action: "SUSPEND" | "REACTIVATE", reason: string, until: Date | null, now: Date) {
  const target = await tx.member.findUnique({ where: { id }, select: { role: true, status: true } });
  if (!target || target.status === "DELETED") return "NOT_FOUND" as const;
  if (action === "SUSPEND") {
    if (target.status !== "ACTIVE" || (target.role === "ADMIN" && await tx.member.count({ where: { role: "ADMIN", status: "ACTIVE" } }) <= 1)) return "CONFLICT" as const;
    await tx.member.update({ where: { id }, data: { status: "SUSPENDED", suspendedUntil: until } });
  } else {
    if (target.status !== "SUSPENDED") return "CONFLICT" as const;
    await tx.member.update({ where: { id }, data: { status: "ACTIVE", suspendedUntil: null } });
  }
  await tx.authSession.updateMany({ where: { memberId: id, revokedAt: null }, data: { revokedAt: now } });
  const log = await tx.auditLog.create({ data: { actorId, action: action === "SUSPEND" ? "MEMBER_SUSPENDED" : "MEMBER_REACTIVATED", targetType: "MEMBER", targetId: id, reason, metadata: { until: until?.toISOString() ?? null } } });
  return { id, status: action === "SUSPEND" ? "SUSPENDED" : "ACTIVE", auditId: log.id };
}

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 16_384) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createMemberModerationHandler(deps: Dependencies) {
  return async (request: Request, id: string): Promise<Response> => {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND", "Member not found.");
      const parsed = actionInput.safeParse(await body(request));
      if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const now = new Date(), until = parsed.data.until ? new Date(parsed.data.until) : null;
      if (until && until <= now) return fail(400, "INVALID_INPUT", "Suspension end must be in the future.");
      const result = await retryTransaction(deps.db, async (tx) => {
        await lockModerationMembers(tx, actor.id, id);
        const current = await tx.member.findUnique({ where: { id: actor.id }, select: { role: true, status: true, verifiedAt: true } });
        if (current?.role !== "ADMIN" || current.status !== "ACTIVE" || !current.verifiedAt) return "FORBIDDEN" as const;
        return applyMemberModeration(tx, actor.id, id, parsed.data.action, parsed.data.reason, until, now);
      });
      if (result === "FORBIDDEN") return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (result === "NOT_FOUND") return fail(404, "NOT_FOUND", "Member not found.");
      if (result === "CONFLICT") return fail(409, "CONFLICT", "This action is not available for the member.");
      return Response.json({ data: result }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
