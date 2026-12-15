import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { applyContentModeration } from "../moderation/content-handler";
import { applyMemberModeration, lockModerationMembers } from "../moderation/member-handler";
import { retryTransaction } from "../sessions/service";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");
const moderationInput = z.strictObject({ action: z.enum(["HIDE", "UNHIDE", "SUSPEND", "REACTIVATE"]), until: z.iso.datetime({ offset: true }).optional() }).refine((value) => value.action === "SUSPEND" || value.until === undefined);
const actionInput = z.strictObject({ action: z.enum(["RESOLVE", "DISMISS"]), reason: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)), moderation: moderationInput.optional() });

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 16_384) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createAdminReportHandler(route: "queue" | "action", deps: Dependencies) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (route === "queue" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        const { page, limit } = parsed.data;
        const [data, total] = await deps.db.$transaction([
          deps.db.report.findMany({ select: { id: true, reporter: { select: { id: true, name: true } }, targetMemberId: true, targetPostId: true, targetReviewId: true, appealActionId: true, targetMember: { select: { name: true, status: true } }, targetPost: { select: { title: true, scope: true, status: true, member: { select: { id: true, name: true, status: true } } } }, targetReview: { select: { rating: true, comment: true, hiddenAt: true, reviewer: { select: { id: true, name: true, status: true } } } }, appealAction: { select: { action: true, targetType: true, targetId: true, reason: true } }, reason: true, details: true, status: true, createdAt: true, resolvedAt: true, resolution: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.report.count(),
        ]);
        const ids = (type: string) => data.flatMap((item) => item.appealAction?.targetType === type ? [item.appealAction.targetId] : []);
        const [members, posts, reviews] = await deps.db.$transaction([
          deps.db.member.findMany({ where: { id: { in: ids("MEMBER") } }, select: { id: true, name: true, status: true } }),
          deps.db.servicePost.findMany({ where: { id: { in: ids("POST") } }, select: { id: true, title: true, status: true } }),
          deps.db.review.findMany({ where: { id: { in: ids("REVIEW") } }, select: { id: true, rating: true, hiddenAt: true, reviewer: { select: { name: true } } } }),
        ]);
        const enriched = data.map((item) => {
          const action = item.appealAction;
          if (!action) return { ...item, appealTarget: null };
          const member = action.targetType === "MEMBER" ? members.find((entry) => entry.id === action.targetId) : undefined;
          const post = action.targetType === "POST" ? posts.find((entry) => entry.id === action.targetId) : undefined;
          const review = action.targetType === "REVIEW" ? reviews.find((entry) => entry.id === action.targetId) : undefined;
          const appealTarget = member ? { id: member.id, type: "MEMBER", label: member.name, status: member.status } : post ? { id: post.id, type: "POST", label: post.title, status: post.status } : review ? { id: review.id, type: "REVIEW", label: `${review.rating}/5 review by ${review.reviewer.name}`, status: review.hiddenAt ? "HIDDEN" : "VISIBLE" } : null;
          return { ...item, appealTarget };
        });
        return Response.json({ data: enriched, meta: { page, limit, total } }, { headers });
      }
      if (route === "action" && request.method === "POST") {
        if (!id || !z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND", "Report not found.");
        const parsed = actionInput.safeParse(await body(request));
        if (!parsed.success) return invalid();
        const now = new Date(), moderation = parsed.data.moderation, until = moderation?.until ? new Date(moderation.until) : null;
        if (until && until <= now) return invalid();
        const result = await retryTransaction(deps.db, async (tx) => {
          const initial = await tx.report.findUnique({ where: { id }, select: { targetMemberId: true, targetPostId: true, targetReviewId: true, appealAction: { select: { targetType: true, targetId: true } } } });
          if (!initial) return "NOT_FOUND" as const;
          const target = initial.targetMemberId ? { type: "MEMBER", id: initial.targetMemberId } : initial.targetPostId ? { type: "POST", id: initial.targetPostId } : initial.targetReviewId ? { type: "REVIEW", id: initial.targetReviewId } : initial.appealAction ? { type: initial.appealAction.targetType, id: initial.appealAction.targetId } : null;
          const memberAction = moderation?.action === "SUSPEND" || moderation?.action === "REACTIVATE";
          if (moderation && (!target || (memberAction ? target.type !== "MEMBER" : target.type !== "POST" && target.type !== "REVIEW"))) return "CONFLICT" as const;
          if (moderation && memberAction && target) await lockModerationMembers(tx, actor.id, target.id);
          else await lockMember(tx, actor.id);
          const current = await tx.member.findUnique({ where: { id: actor.id }, select: { role: true, status: true, verifiedAt: true } });
          if (current?.role !== "ADMIN" || current.status !== "ACTIVE" || !current.verifiedAt) return "FORBIDDEN" as const;
          await tx.$queryRaw`SELECT id FROM "Report" WHERE id = ${id} FOR UPDATE`;
          const report = await tx.report.findUnique({ where: { id }, select: { status: true } });
          if (!report) return "NOT_FOUND" as const;
          if (report.status !== "OPEN") return "CONFLICT" as const;
          if (moderation && target) {
            if ((moderation.action === "SUSPEND" || moderation.action === "REACTIVATE") && target.type === "MEMBER") {
              const outcome = await applyMemberModeration(tx, actor.id, target.id, moderation.action, parsed.data.reason, until, now);
              if (outcome === "NOT_FOUND" || outcome === "CONFLICT") return outcome;
            } else if ((moderation.action === "HIDE" || moderation.action === "UNHIDE") && (target.type === "POST" || target.type === "REVIEW")) {
              const outcome = await applyContentModeration(tx, actor.id, target.type, target.id, moderation.action, parsed.data.reason);
              if (outcome !== "OK") return outcome;
            } else return "CONFLICT" as const;
          }
          const status = parsed.data.action === "RESOLVE" ? "RESOLVED" : "DISMISSED";
          await tx.report.update({ where: { id }, data: { status, resolvedAt: now, resolvedById: actor.id, resolution: parsed.data.reason } });
          await tx.auditLog.create({ data: { actorId: actor.id, action: `REPORT_${status}`, targetType: "REPORT", targetId: id, reason: parsed.data.reason, metadata: {} } });
          return status;
        });
        if (result === "FORBIDDEN") return fail(403, "FORBIDDEN", "Administrator access is required.");
        if (result === "NOT_FOUND") return fail(404, "NOT_FOUND", "Report not found.");
        if (result === "CONFLICT") return fail(409, "CONFLICT", "Report is no longer open.");
        return Response.json({ data: { id, status: result } }, { headers });
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
