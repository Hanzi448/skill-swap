import "server-only";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const input = z.strictObject({ targetType: z.enum(["POST", "REVIEW"]), targetId: z.uuid(), action: z.enum(["HIDE", "UNHIDE"]), reason: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)) });

/** Caller holds the administrator lock and has rechecked authorization. */
export async function applyContentModeration(tx: Prisma.TransactionClient, actorId: string, targetType: "POST" | "REVIEW", targetId: string, action: "HIDE" | "UNHIDE", reason: string) {
  let metadata: { previousStatus?: string } = {}, auditTime = new Date(), recipientId: string;
  if (targetType === "POST") {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ServicePost" WHERE id = ${targetId} FOR UPDATE`;
    if (!rows.length) return "NOT_FOUND" as const;
    const post = await tx.servicePost.findUniqueOrThrow({ where: { id: targetId }, select: { status: true, memberId: true } });
    recipientId = post.memberId;
    const latest = await tx.auditLog.findFirst({ where: { targetType: "POST", targetId, action: { in: ["POST_HIDDEN", "POST_UNHIDDEN"] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { createdAt: true } });
    if (latest && latest.createdAt >= auditTime) auditTime = new Date(latest.createdAt.getTime() + 1);
    if (action === "HIDE") {
      if (post.status !== "OPEN" && post.status !== "CLOSED") return "CONFLICT" as const;
      metadata = { previousStatus: post.status };
      await tx.servicePost.update({ where: { id: targetId }, data: { status: "HIDDEN" } });
    } else {
      if (post.status !== "HIDDEN") return "CONFLICT" as const;
      const previous = await tx.auditLog.findFirst({ where: { targetType: "POST", targetId, action: "POST_HIDDEN" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { metadata: true } });
      const prior = z.object({ previousStatus: z.enum(["OPEN", "CLOSED"]) }).safeParse(previous?.metadata);
      if (!prior.success) return "CONFLICT" as const;
      await tx.servicePost.update({ where: { id: targetId }, data: { status: prior.data.previousStatus } });
    }
  } else {
    const changed = await tx.review.updateMany({ where: { id: targetId, hiddenAt: action === "HIDE" ? null : { not: null } }, data: { hiddenAt: action === "HIDE" ? new Date() : null } });
    if (!changed.count) return await tx.review.findUnique({ where: { id: targetId }, select: { id: true } }) ? "CONFLICT" as const : "NOT_FOUND" as const;
    recipientId = (await tx.review.findUniqueOrThrow({ where: { id: targetId }, select: { reviewerId: true } })).reviewerId;
  }
  const audit = await tx.auditLog.create({ data: { actorId, action: `${targetType}_${action === "HIDE" ? "HIDDEN" : "UNHIDDEN"}`, targetType, targetId, reason, metadata, createdAt: auditTime } });
  await tx.notification.create({ data: { memberId: recipientId, eventKey: `moderation/${audit.id}`, type: action === "HIDE" ? "moderation.hidden" : "moderation.unhidden", message: `An administrator ${action === "HIDE" ? "hid" : "restored"} your ${targetType.toLowerCase()}.`, entityId: audit.id } });
  return "OK" as const;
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

export function createContentModerationHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      const parsed = input.safeParse(await body(request));
      if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const { targetType, targetId, action, reason } = parsed.data;
      const result = await deps.db.$transaction(async (tx) => {
        await lockMember(tx, actor.id);
        const current = await tx.member.findUnique({ where: { id: actor.id }, select: { status: true, role: true, verifiedAt: true } });
        if (current?.status !== "ACTIVE" || current.role !== "ADMIN" || !current.verifiedAt) return "FORBIDDEN" as const;
        return applyContentModeration(tx, actor.id, targetType, targetId, action, reason);
      });
      if (result === "FORBIDDEN") return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (result === "NOT_FOUND") return fail(404, "NOT_FOUND", "Content not found.");
      if (result === "CONFLICT") return fail(409, "CONFLICT", "This action is not available for the content.");
      return Response.json({ data: { targetType, targetId, action } }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
