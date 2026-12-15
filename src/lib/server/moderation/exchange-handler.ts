import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { retryTransaction } from "../sessions/service";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const input = z.strictObject({ action: z.literal("CANCEL"), reason: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)) });

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 16_384) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createExchangeModerationHandler(deps: Dependencies) {
  return async (request: Request, id: string): Promise<Response> => {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND", "Exchange not found.");
      const parsed = input.safeParse(await body(request));
      if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const result = await retryTransaction(deps.db, async (tx) => {
        const initial = await tx.proposal.findUnique({ where: { id }, select: { memberAId: true, memberBId: true } });
        if (!initial) return "NOT_FOUND" as const;
        for (const memberId of [...new Set([actor.id, initial.memberAId, initial.memberBId])].sort()) await lockMember(tx, memberId);
        const current = await tx.member.findUnique({ where: { id: actor.id }, select: { status: true, role: true, verifiedAt: true } });
        if (current?.status !== "ACTIVE" || current.role !== "ADMIN" || !current.verifiedAt) return "FORBIDDEN" as const;
        await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${id} FOR UPDATE`;
        const proposal = await tx.proposal.findUniqueOrThrow({ where: { id }, include: { session: true } });
        if (!["PENDING", "ACCEPTED"].includes(proposal.status) || proposal.session?.status === "COMPLETED") return "CONFLICT" as const;
        if (proposal.session) {
          await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${proposal.session.id} FOR UPDATE`;
          if (proposal.session.status !== "CANCELLED") {
            await tx.session.update({ where: { id: proposal.session.id }, data: { status: "CANCELLED", version: { increment: 1 } } });
            await tx.rescheduleRequest.updateMany({ where: { sessionId: proposal.session.id, status: "PENDING" }, data: { status: "WITHDRAWN" } });
          }
        }
        await tx.proposal.update({ where: { id }, data: { status: "CANCELLED" } });
        const audit = await tx.auditLog.create({ data: { actorId: actor.id, action: "EXCHANGE_CANCELLED", targetType: "PROPOSAL", targetId: id, reason: parsed.data.reason, metadata: {} } });
        const now = new Date(), eventKey = `proposal/${id}/admin-cancelled/${audit.id}`, message = "An administrator cancelled your exchange.";
        for (const memberId of [proposal.memberAId, proposal.memberBId]) {
          await tx.notification.create({ data: { memberId, eventKey, type: "proposal.cancelled", message, entityId: id } });
          await tx.emailOutbox.create({ data: { memberId, eventKey, template: "proposal.event", payload: { proposalId: id, message }, nextAttemptAt: now } });
        }
        return "OK" as const;
      });
      if (result === "FORBIDDEN") return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (result === "NOT_FOUND") return fail(404, "NOT_FOUND", "Exchange not found.");
      if (result === "CONFLICT") return fail(409, "CONFLICT", "The exchange cannot be cancelled.");
      return Response.json({ data: { id, status: "CANCELLED" } }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
