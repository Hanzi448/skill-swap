import "server-only";

import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import type { z } from "zod";
import { canAct, effectiveStatus } from "../../../features/proposals/rules";
import { proposalAction, proposalCreate, proposalTerms } from "../../validation/proposal";
import { lockMember } from "../auth/sessions";
import { retryTransaction } from "../sessions/service";

type Terms = z.infer<typeof proposalTerms>;
type Create = z.infer<typeof proposalCreate>;
type Action = z.infer<typeof proposalAction>;
type Tx = Prisma.TransactionClient;

export const proposalSelect = {
  id: true, memberA: { select: { id: true, name: true } }, memberB: { select: { id: true, name: true } },
  postId: true, status: true, currentRevisionId: true, createdAt: true, expiresAt: true, acceptedAt: true,
  session: { select: { id: true, status: true } },
  revisions: { orderBy: { sequence: "asc" }, select: {
    id: true, sequence: true, authorId: true, scope: true, durationMinutes: true, mode: true, createdAt: true,
    offeredSkill: { select: { id: true, name: true } }, requestedSkill: { select: { id: true, name: true } },
  } },
} satisfies Prisma.ProposalSelect;

export class ProposalError extends Error {
  constructor(public readonly kind: "NOT_FOUND" | "CONFLICT" | "INCOMPLETE") { super(kind); }
}

/** Persist due expirations in bounded batches; reads and actions also enforce the deadline. */
export async function expireProposals(db: PrismaClient, limit: number, now = new Date(), proposalId?: string) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid batch size");
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "Proposal" SET status = 'EXPIRED', "updatedAt" = ${now}
    WHERE id IN (
      SELECT id FROM "Proposal" WHERE status = 'PENDING' AND "expiresAt" <= ${now}
        AND (${proposalId ?? null}::text IS NULL OR id = ${proposalId ?? null}::text)
      ORDER BY "expiresAt", id LIMIT ${limit} FOR UPDATE SKIP LOCKED
    ) RETURNING id
  `;
  return rows.length;
}

async function lockMembers(tx: Tx, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) await lockMember(tx, id);
}

async function ready(tx: Tx, id: string) {
  const member = await tx.member.findUnique({ where: { id }, select: {
    status: true, verifiedAt: true, name: true, remoteOk: true, onsiteOk: true,
    skills: { select: { kind: true }, where: { skill: { status: "APPROVED", category: { active: true } } } },
    _count: { select: { availability: true } },
  } });
  return !!member && member.status === "ACTIVE" && !!member.verifiedAt && !!member.name.trim() &&
    (member.remoteOk || member.onsiteOk) && member._count.availability > 0 &&
    member.skills.some((skill) => skill.kind === "OFFERED") && member.skills.some((skill) => skill.kind === "WANTED");
}

async function validTerms(tx: Tx, terms: Terms) {
  const ids = [...new Set([terms.offeredSkillId, terms.requestedSkillId])];
  return (await tx.skill.count({ where: { id: { in: ids }, status: "APPROVED", category: { active: true } } })) === ids.length;
}

async function event(tx: Tx, recipientId: string, proposalId: string, key: string, message: string, now: Date) {
  const eventKey = `proposal/${proposalId}/${key}`;
  await tx.notification.create({ data: { memberId: recipientId, eventKey, type: `proposal.${key.split("/")[0]}`, message, entityId: proposalId } });
  await tx.emailOutbox.create({ data: { memberId: recipientId, eventKey, template: "proposal.event", payload: { proposalId, message }, nextAttemptAt: now } });
}

export async function createProposal(db: PrismaClient, actorId: string, input: Create, now = new Date()) {
  if (actorId === input.recipientId) throw new ProposalError("NOT_FOUND");
  return retryTransaction(db, async (tx) => {
    await lockMembers(tx, [actorId, input.recipientId]);
    if (!await ready(tx, actorId)) throw new ProposalError("INCOMPLETE");
    if (!await ready(tx, input.recipientId)) throw new ProposalError("NOT_FOUND");
    if (!await validTerms(tx, input)) throw new ProposalError("NOT_FOUND");
    if (input.postId) {
      const post = await tx.servicePost.findFirst({ where: { id: input.postId, memberId: input.recipientId, status: "OPEN", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } });
      if (!post) throw new ProposalError("NOT_FOUND");
    }
    const root = await tx.proposal.create({ data: { memberAId: actorId, memberBId: input.recipientId, postId: input.postId, expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000), createdAt: now } });
    const revision = await tx.proposalRevision.create({ data: { proposalId: root.id, sequence: 1, authorId: actorId, offeredSkillId: input.offeredSkillId, requestedSkillId: input.requestedSkillId, scope: input.scope, durationMinutes: input.durationMinutes, mode: input.mode, createdAt: now } });
    await tx.proposal.update({ where: { id: root.id }, data: { currentRevisionId: revision.id } });
    await event(tx, input.recipientId, root.id, `received/${revision.id}`, "You received a proposal.", now);
    return tx.proposal.findUniqueOrThrow({ where: { id: root.id }, select: proposalSelect });
  });
}

export async function actOnProposal(db: PrismaClient, actorId: string, id: string, input: Action, now = new Date()) {
  const result = await retryTransaction(db, async (tx) => {
    const initial = await tx.proposal.findFirst({ where: { id, OR: [{ memberAId: actorId }, { memberBId: actorId }] }, select: { memberAId: true, memberBId: true } });
    if (!initial) throw new ProposalError("NOT_FOUND");
    await lockMembers(tx, [initial.memberAId, initial.memberBId]);
    await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${id} FOR UPDATE`;
    const root = await tx.proposal.findUniqueOrThrow({ where: { id }, include: { currentRevision: true, session: true, memberA: { select: { status: true } }, memberB: { select: { status: true } } } });
    if (root.memberA.status !== "ACTIVE" || root.memberB.status !== "ACTIVE") throw new ProposalError("CONFLICT");
    if (root.status === "PENDING" && root.expiresAt <= now) {
      await tx.proposal.update({ where: { id }, data: { status: "EXPIRED" } });
      return null;
    }
    if (!root.currentRevision || root.currentRevisionId !== input.expectedRevisionId || !canAct({ action: input.action, status: effectiveStatus(root.status, root.expiresAt, now), actorId, authorId: root.currentRevision.authorId, isParticipant: true, sessionCompleted: root.session?.status === "COMPLETED" })) throw new ProposalError("CONFLICT");
    const otherId = actorId === root.memberAId ? root.memberBId : root.memberAId;
    if (input.action === "COUNTER") {
      if (!await validTerms(tx, input.terms)) throw new ProposalError("NOT_FOUND");
      const revision = await tx.proposalRevision.create({ data: { ...input.terms, proposalId: id, sequence: root.currentRevision.sequence + 1, authorId: actorId, createdAt: now } });
      await tx.proposal.update({ where: { id }, data: { currentRevisionId: revision.id } });
      await event(tx, otherId, id, `countered/${revision.id}`, "Your proposal received a counteroffer.", now);
    } else {
      const status = input.action === "ACCEPT" ? "ACCEPTED" : input.action === "REJECT" ? "REJECTED" : input.action === "WITHDRAW" ? "WITHDRAWN" : "CANCELLED";
      if (input.action === "CANCEL" && root.session && root.session.status !== "CANCELLED") {
        await tx.session.update({ where: { id: root.session.id }, data: { status: "CANCELLED", version: { increment: 1 } } });
        await tx.rescheduleRequest.updateMany({ where: { sessionId: root.session.id, status: "PENDING" }, data: { status: "WITHDRAWN" } });
      }
      await tx.proposal.update({ where: { id }, data: { status, ...(status === "ACCEPTED" ? { acceptedAt: now } : {}) } });
      await event(tx, otherId, id, `${status.toLowerCase()}/${root.currentRevision.id}`, `Your proposal was ${status.toLowerCase()}.`, now);
    }
    return tx.proposal.findUniqueOrThrow({ where: { id }, select: proposalSelect });
  });
  if (!result) throw new ProposalError("CONFLICT");
  return result;
}
