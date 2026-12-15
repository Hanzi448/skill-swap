import "server-only";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import type { z } from "zod";
import { reviewCreate, reviewPatch } from "../../validation/review";
import { retryTransaction } from "../sessions/service";

const DAY = 86_400_000;
const ownSelect = { id: true, rating: true, comment: true, createdAt: true, updatedAt: true } satisfies Prisma.ReviewSelect;
export class ReviewError extends Error {
  constructor(public readonly kind: "NOT_FOUND" | "CONFLICT") { super(kind); }
}

export async function ownReview(db: PrismaClient, actorId: string, sessionId: string, now = new Date()) {
  const session = await db.session.findFirst({ where: { id: sessionId, OR: [{ memberAId: actorId }, { memberBId: actorId }] }, select: { status: true, completedAt: true, reviews: { where: { reviewerId: actorId }, select: ownSelect } } });
  if (!session) throw new ReviewError("NOT_FOUND");
  const review = session.reviews[0] ?? null;
  return { status: session.status, completedAt: session.completedAt, review, canSubmit: !review && session.status === "COMPLETED" && !!session.completedAt && now >= session.completedAt && now.getTime() < session.completedAt.getTime() + 14 * DAY, canEdit: !!review && now.getTime() < review.createdAt.getTime() + DAY };
}

export async function submitReview(db: PrismaClient, actorId: string, sessionId: string, input: z.infer<typeof reviewCreate>, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Session" WHERE id = ${sessionId} AND ("memberAId" = ${actorId} OR "memberBId" = ${actorId}) FOR UPDATE`;
    if (!rows.length) throw new ReviewError("NOT_FOUND");
    const session = await tx.session.findUniqueOrThrow({ where: { id: sessionId }, select: { memberAId: true, memberBId: true, status: true, completedAt: true } });
    const actor = await tx.member.findUnique({ where: { id: actorId }, select: { status: true, verifiedAt: true } });
    if (!actor || actor.status !== "ACTIVE" || !actor.verifiedAt || session.status !== "COMPLETED" || !session.completedAt || now < session.completedAt || now.getTime() >= session.completedAt.getTime() + 14 * DAY || await tx.review.findUnique({ where: { sessionId_reviewerId: { sessionId, reviewerId: actorId } }, select: { id: true } })) throw new ReviewError("CONFLICT");
    const revieweeId = actorId === session.memberAId ? session.memberBId : session.memberAId;
    const review = await tx.review.create({ data: { sessionId, reviewerId: actorId, revieweeId, rating: input.rating, comment: input.comment || null, createdAt: now }, select: ownSelect });
    const eventKey = `review/${review.id}/submitted`, message = "Your exchange partner submitted a review.";
    await tx.notification.create({ data: { memberId: revieweeId, eventKey, type: "review.submitted", message, entityId: sessionId } });
    await tx.emailOutbox.create({ data: { memberId: revieweeId, eventKey, template: "review.event", payload: { sessionId, message }, nextAttemptAt: now } });
    return review;
  });
}

export async function editReview(db: PrismaClient, actorId: string, id: string, input: z.infer<typeof reviewPatch>, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Review" WHERE id = ${id} AND "reviewerId" = ${actorId} FOR UPDATE`;
    if (!rows.length) throw new ReviewError("NOT_FOUND");
    const review = await tx.review.findUniqueOrThrow({ where: { id }, select: { createdAt: true, reviewer: { select: { status: true, verifiedAt: true } } } });
    if (review.reviewer.status !== "ACTIVE" || !review.reviewer.verifiedAt || now.getTime() >= review.createdAt.getTime() + DAY) throw new ReviewError("CONFLICT");
    return tx.review.update({ where: { id }, data: { ...(input.rating !== undefined && { rating: input.rating }), ...(input.comment !== undefined && { comment: input.comment || null }) }, select: ownSelect });
  });
}

export async function publicReviews(db: PrismaClient, memberId: string, page: number, limit: number, now = new Date()) {
  const member = await db.member.findFirst({ where: { id: memberId, status: "ACTIVE" }, select: { id: true } });
  if (!member) throw new ReviewError("NOT_FOUND");
  const where: Prisma.ReviewWhereInput = { revieweeId: memberId, hiddenAt: null, session: { status: "COMPLETED", OR: [{ completedAt: { lte: new Date(now.getTime() - 14 * DAY) } }, { reviews: { some: { reviewerId: memberId } } }] } };
  const [data, aggregate] = await db.$transaction([
    db.review.findMany({ where, select: { id: true, rating: true, comment: true, createdAt: true, reviewer: { select: { id: true, name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
    db.review.aggregate({ where, _count: { _all: true }, _avg: { rating: true } }),
  ]);
  return { data, meta: { page, limit, total: aggregate._count._all, averageRating: aggregate._avg.rating } };
}
