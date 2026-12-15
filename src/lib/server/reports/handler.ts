import "server-only";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { reportInput } from "../../validation/report";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 16_384) { await reader.cancel(); return null; }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createReportHandler(route: "create" | "mine", deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      if (route === "mine" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        const { page, limit } = parsed.data, where = { reporterId: actor.id };
        const [data, total] = await deps.db.$transaction([
          deps.db.report.findMany({ where, select: { id: true, reason: true, details: true, status: true, targetMemberId: true, targetPostId: true, targetReviewId: true, appealActionId: true, createdAt: true, resolvedAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.report.count({ where }),
        ]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      if (route === "create" && request.method === "POST") {
        const parsed = reportInput.safeParse(await readBody(request));
        if (!parsed.success) return invalid();
        const { targetType, targetId, reason, details } = parsed.data;
        const now = new Date();
        const result = await deps.db.$transaction(async (tx) => {
          await lockMember(tx, actor.id);
          const current = await tx.member.findUnique({ where: { id: actor.id }, select: { status: true, verifiedAt: true } });
          if (current?.status !== "ACTIVE" || !current.verifiedAt) return null;
          if (targetType === "MEMBER" && !await tx.member.findFirst({ where: { id: targetId, status: "ACTIVE" }, select: { id: true } })) return null;
          if (targetType === "POST" && !await tx.servicePost.findFirst({ where: { id: targetId, status: "OPEN", member: { status: "ACTIVE" }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } })) return null;
          if (targetType === "REVIEW") {
            const review = await tx.review.findFirst({ where: { id: targetId, hiddenAt: null, reviewee: { status: "ACTIVE" }, session: { status: "COMPLETED" } }, select: { sessionId: true, revieweeId: true, session: { select: { completedAt: true } } } });
            // A review is public only after the deadline or when its recipient also reviewed.
            if (!review?.session.completedAt || (review.session.completedAt.getTime() > now.getTime() - 14 * 86_400_000 && !await tx.review.findFirst({ where: { sessionId: review.sessionId, reviewerId: review.revieweeId }, select: { id: true } }))) return null;
          }
          if (targetType === "APPEAL") {
            const action = await tx.auditLog.findUnique({ where: { id: targetId }, select: { action: true, targetType: true, targetId: true } });
            if (!action) return null;
            if (action.action === "POST_HIDDEN" && action.targetType === "POST") {
              if (!await tx.servicePost.findFirst({ where: { id: action.targetId, memberId: actor.id }, select: { id: true } })) return null;
            } else if (action.action === "REVIEW_HIDDEN" && action.targetType === "REVIEW") {
              if (!await tx.review.findFirst({ where: { id: action.targetId, reviewerId: actor.id }, select: { id: true } })) return null;
            } else return null;
          }
          return tx.report.create({ data: { reporterId: actor.id, reason, details, ...(targetType === "MEMBER" ? { targetMemberId: targetId } : targetType === "POST" ? { targetPostId: targetId } : targetType === "REVIEW" ? { targetReviewId: targetId } : { appealActionId: targetId }) }, select: { id: true, status: true, createdAt: true } });
        });
        return result ? Response.json({ data: result }, { status: 201, headers }) : fail(404, "NOT_FOUND", "The report target was not found.");
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
