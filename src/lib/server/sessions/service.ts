import "server-only";

import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import type { z } from "zod";
import { sessionCreate, sessionAction, rescheduleCreate, rescheduleAction } from "../../validation/session";
import { lockMember } from "../auth/sessions";

type Tx = Prisma.TransactionClient;
type Create = z.infer<typeof sessionCreate>;
type Action = z.infer<typeof sessionAction>;
type Reschedule = z.infer<typeof rescheduleCreate>;
type RescheduleAction = z.infer<typeof rescheduleAction>;
type Details = Pick<Create, "startAt" | "meetingLink" | "location">;

export class SessionError extends Error {
  constructor(public readonly kind: "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE" | "CLASH") { super(kind); }
}

export const sessionSelect = {
  id: true, proposalId: true, memberA: { select: { id: true, name: true } }, memberB: { select: { id: true, name: true } },
  startAt: true, endAt: true, mode: true, meetingLink: true, location: true, proposedById: true, status: true,
  confirmedAAt: true, confirmedBAt: true, completedAt: true, version: true,
  reschedules: { where: { status: "PENDING" }, take: 1, orderBy: { createdAt: "desc" }, select: { id: true, proposedById: true, startAt: true, endAt: true, meetingLink: true, location: true, status: true, baseVersion: true, createdAt: true } },
} satisfies Prisma.SessionSelect;

export async function retryTransaction<T>(db: PrismaClient, work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(work); }
    catch (error) {
      const isRetryable = !!error && typeof error === "object" && "code" in error && (error.code === "P2034" ||
        (error.code === "P2010" && "meta" in error && !!error.meta && typeof error.meta === "object" && "code" in error.meta && (error.meta.code === "40P01" || error.meta.code === "40001")));
      if (attempt >= 2 || !isRetryable) throw error;
    }
  }
}

async function lockMembers(tx: Tx, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) await lockMember(tx, id);
}

async function event(tx: Tx, recipientId: string, sessionId: string, key: string, message: string, now: Date) {
  const eventKey = `session/${sessionId}/${key}`;
  await tx.notification.create({ data: { memberId: recipientId, eventKey, type: `session.${key.split("/")[0]}`, message, entityId: sessionId } });
  await tx.emailOutbox.create({ data: { memberId: recipientId, eventKey, template: "session.event", payload: { sessionId, message }, nextAttemptAt: now } });
}

function times(input: Details, mode: "REMOTE" | "ONSITE", minutes: number, now: Date) {
  const start = new Date(input.startAt);
  if (start <= now || (mode === "REMOTE" ? !input.meetingLink || !!input.location : !input.location || !!input.meetingLink)) throw new SessionError("CONFLICT");
  return { startAt: start, endAt: new Date(start.getTime() + minutes * 60_000), meetingLink: input.meetingLink ?? null, location: input.location ?? null };
}

/** Check every local minute covered by the interval, including DST transitions. */
async function checkAvailability(tx: Tx, ids: string[], start: Date, end: Date) {
  const startUtc = start.toISOString(), endUtc = end.toISOString();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT m.id FROM "Member" m
    WHERE m.id IN (${ids[0]}, ${ids[1]}) AND m.status = 'ACTIVE' AND m."verifiedAt" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM generate_series(date_trunc('minute', ${startUtc}::timestamptz, 'UTC'), ${endUtc}::timestamptz - interval '1 millisecond', interval '1 minute') t(instant)
        WHERE NOT EXISTS (
          SELECT 1 FROM "Availability" a WHERE a."memberId" = m.id
          AND a.weekday = extract(isodow FROM greatest(t.instant, ${startUtc}::timestamptz) AT TIME ZONE m.timezone)::int - 1
          AND a."startMinute" <= (extract(hour FROM greatest(t.instant, ${startUtc}::timestamptz) AT TIME ZONE m.timezone)::int * 60 + extract(minute FROM greatest(t.instant, ${startUtc}::timestamptz) AT TIME ZONE m.timezone)::int)
          AND a."endMinute" > (extract(hour FROM greatest(t.instant, ${startUtc}::timestamptz) AT TIME ZONE m.timezone)::int * 60 + extract(minute FROM greatest(t.instant, ${startUtc}::timestamptz) AT TIME ZONE m.timezone)::int)
        )
      )`;
  if (rows.length !== 2) throw new SessionError("UNAVAILABLE");
}

async function checkClash(tx: Tx, ids: string[], startAt: Date, endAt: Date, excludeId: string) {
  const clash = await tx.session.findFirst({ where: { id: { not: excludeId }, status: "CONFIRMED", startAt: { lt: endAt }, endAt: { gt: startAt }, OR: [{ memberAId: { in: ids } }, { memberBId: { in: ids } }] }, select: { id: true } });
  if (clash) throw new SessionError("CLASH");
}

async function lockedSession(tx: Tx, actorId: string, id: string) {
  const initial = await tx.session.findFirst({ where: { id, OR: [{ memberAId: actorId }, { memberBId: actorId }] }, select: { memberAId: true, memberBId: true, proposalId: true } });
  if (!initial) throw new SessionError("NOT_FOUND");
  await lockMembers(tx, [initial.memberAId, initial.memberBId]);
  await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${initial.proposalId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${id} FOR UPDATE`;
  const session = await tx.session.findUniqueOrThrow({ where: { id }, include: { proposal: { include: { currentRevision: true } }, memberA: { select: { status: true, verifiedAt: true } }, memberB: { select: { status: true, verifiedAt: true } } } });
  if (session.memberA.status !== "ACTIVE" || session.memberB.status !== "ACTIVE" || !session.memberA.verifiedAt || !session.memberB.verifiedAt || session.proposal.status !== "ACCEPTED" || !session.proposal.currentRevision) throw new SessionError("CONFLICT");
  return session;
}

export async function createScheduledSession(db: PrismaClient, actorId: string, input: Create, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const initial = await tx.proposal.findFirst({ where: { id: input.proposalId, OR: [{ memberAId: actorId }, { memberBId: actorId }] }, select: { memberAId: true, memberBId: true } });
    if (!initial) throw new SessionError("NOT_FOUND");
    const ids = [initial.memberAId, initial.memberBId];
    await lockMembers(tx, ids);
    await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${input.proposalId} FOR UPDATE`;
    const proposal = await tx.proposal.findUniqueOrThrow({ where: { id: input.proposalId }, include: { currentRevision: true, session: true } });
    if (proposal.status !== "ACCEPTED" || !proposal.currentRevision) throw new SessionError("CONFLICT");
    if (proposal.session) return tx.session.findUniqueOrThrow({ where: { id: proposal.session.id }, select: sessionSelect });
    const details = times(input, proposal.currentRevision.mode, proposal.currentRevision.durationMinutes, now);
    await checkAvailability(tx, ids, details.startAt, details.endAt);
    const session = await tx.session.create({ data: { proposalId: proposal.id, memberAId: ids[0], memberBId: ids[1], proposedById: actorId, mode: proposal.currentRevision.mode, ...details } });
    await event(tx, actorId === ids[0] ? ids[1] : ids[0], session.id, `proposed/${session.version}`, "A session time was proposed.", now);
    return tx.session.findUniqueOrThrow({ where: { id: session.id }, select: sessionSelect });
  });
}

export async function actOnSession(db: PrismaClient, actorId: string, id: string, input: Action, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const session = await lockedSession(tx, actorId, id);
    const ids = [session.memberAId, session.memberBId], other = actorId === ids[0] ? ids[1] : ids[0];
    const alreadyConfirmed = actorId === ids[0] ? session.confirmedAAt : session.confirmedBAt;
    if (input.action === "COMPLETE" && alreadyConfirmed && (session.status === "CONFIRMED" || session.status === "COMPLETED")) return tx.session.findUniqueOrThrow({ where: { id }, select: sessionSelect });
    if (session.version !== input.expectedVersion) throw new SessionError("CONFLICT");
    if (input.action === "CONFIRM") {
      if (session.status !== "PENDING_CONFIRMATION" || session.proposedById === actorId || session.startAt <= now) throw new SessionError("CONFLICT");
      await checkAvailability(tx, ids, session.startAt, session.endAt);
      await checkClash(tx, ids, session.startAt, session.endAt, id);
      await tx.session.update({ where: { id }, data: { status: "CONFIRMED", version: { increment: 1 } } });
      await event(tx, other, id, `confirmed/${session.version + 1}`, "Your session was confirmed.", now);
    } else if (input.action === "CANCEL") {
      if (session.status !== "PENDING_CONFIRMATION" && session.status !== "CONFIRMED") throw new SessionError("CONFLICT");
      await tx.session.update({ where: { id }, data: { status: "CANCELLED", version: { increment: 1 } } });
      await tx.rescheduleRequest.updateMany({ where: { sessionId: id, status: "PENDING" }, data: { status: "WITHDRAWN" } });
      await event(tx, other, id, `cancelled/${session.version + 1}`, "Your session was cancelled.", now);
    } else {
      if (session.status !== "CONFIRMED" || session.endAt > now) throw new SessionError("CONFLICT");
      const both = actorId === ids[0] ? !!session.confirmedBAt : !!session.confirmedAAt;
      await tx.session.update({ where: { id }, data: { ...(actorId === ids[0] ? { confirmedAAt: now } : { confirmedBAt: now }), ...(both ? { status: "COMPLETED", completedAt: now } : {}), version: { increment: 1 } } });
      await tx.rescheduleRequest.updateMany({ where: { sessionId: id, status: "PENDING" }, data: { status: "WITHDRAWN" } });
      await event(tx, other, id, `${both ? "completed" : "completion-confirmed"}/${session.version + 1}`, both ? "Your session is complete." : "Your exchange partner confirmed completion.", now);
    }
    return tx.session.findUniqueOrThrow({ where: { id }, select: sessionSelect });
  });
}

export async function requestReschedule(db: PrismaClient, actorId: string, id: string, input: Reschedule, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const session = await lockedSession(tx, actorId, id);
    if (session.version !== input.expectedVersion || session.status !== "CONFIRMED" || await tx.rescheduleRequest.findFirst({ where: { sessionId: id, status: "PENDING" }, select: { id: true } })) throw new SessionError("CONFLICT");
    const details = times(input, session.mode, session.proposal.currentRevision!.durationMinutes, now), ids = [session.memberAId, session.memberBId];
    await checkAvailability(tx, ids, details.startAt, details.endAt);
    const request = await tx.rescheduleRequest.create({ data: { sessionId: id, proposedById: actorId, baseVersion: session.version, ...details } });
    await event(tx, actorId === ids[0] ? ids[1] : ids[0], id, `reschedule-requested/${request.id}`, "A new session time was proposed.", now);
    return tx.session.findUniqueOrThrow({ where: { id }, select: sessionSelect });
  });
}

export async function actOnReschedule(db: PrismaClient, actorId: string, id: string, requestId: string, input: RescheduleAction, now = new Date()) {
  return retryTransaction(db, async (tx) => {
    const session = await lockedSession(tx, actorId, id);
    const request = await tx.rescheduleRequest.findFirst({ where: { id: requestId, sessionId: id } });
    if (!request || request.status !== "PENDING" || session.status !== "CONFIRMED" || session.version !== input.expectedVersion || request.baseVersion !== session.version || (input.action === "WITHDRAW" ? request.proposedById !== actorId : request.proposedById === actorId)) throw new SessionError("CONFLICT");
    const ids = [session.memberAId, session.memberBId];
    if (input.action === "ACCEPT") {
      if (request.startAt <= now) throw new SessionError("CONFLICT");
      await checkAvailability(tx, ids, request.startAt, request.endAt);
      await checkClash(tx, ids, request.startAt, request.endAt, id);
      await tx.session.update({ where: { id }, data: { startAt: request.startAt, endAt: request.endAt, meetingLink: request.meetingLink, location: request.location, confirmedAAt: null, confirmedBAt: null, version: { increment: 1 } } });
    }
    const status = input.action === "ACCEPT" ? "ACCEPTED" : input.action === "REJECT" ? "REJECTED" : "WITHDRAWN";
    await tx.rescheduleRequest.update({ where: { id: requestId }, data: { status } });
    await event(tx, actorId === ids[0] ? ids[1] : ids[0], id, `reschedule-${status.toLowerCase()}/${requestId}`, `Your reschedule request was ${status.toLowerCase()}.`, now);
    return tx.session.findUniqueOrThrow({ where: { id }, select: sessionSelect });
  });
}
