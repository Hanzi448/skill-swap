import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { createOpaqueToken, hashOpaqueToken } from "./credentials";

const lifetime = 7 * 24 * 60 * 60 * 1000;
type Store = PrismaClient;

/** Serialize session changes against password resets and account state changes. */
export async function lockMember(tx: Prisma.TransactionClient, memberId: string) {
  await tx.$queryRaw`SELECT id FROM "Member" WHERE id = ${memberId} FOR UPDATE`;
}

/** The verified hash must still match after acquiring the member lock. */
export async function createSession(db: Store, memberId: string, verifiedPasswordHash: string, now = new Date()) {
  const token = createOpaqueToken();
  const familyId = randomUUID();
  const expiresAt = new Date(now.getTime() + lifetime);
  const created = await db.$transaction(async (tx) => {
    await lockMember(tx, memberId);
    const member = await tx.member.findUnique({ where: { id: memberId }, select: { status: true, passwordHash: true } });
    if (member?.status !== "ACTIVE" || member.passwordHash !== verifiedPasswordHash) return false;
    await tx.authSession.create({ data: { memberId, familyId, tokenHash: hashOpaqueToken(token), expiresAt } });
    return true;
  });
  return created ? { token, expiresAt, familyId } : null;
}

/** A replay of a rotated token revokes the whole family, including its successor. */
export async function rotateSession(db: Store, token: string, now = new Date()) {
  const tokenHash = hashOpaqueToken(token);
  const nextToken = createOpaqueToken();
  const expiresAt = new Date(now.getTime() + lifetime);
  return db.$transaction(async (tx) => {
    const initial = await tx.authSession.findUnique({ where: { tokenHash }, select: { memberId: true } });
    if (!initial) return null;
    await lockMember(tx, initial.memberId);
    const session = await tx.authSession.findUnique({ where: { tokenHash }, include: { member: { select: { status: true } } } });
    if (!session) return null;
    if (session.replacedById) {
      await tx.authSession.updateMany({ where: { memberId: session.memberId, familyId: session.familyId, revokedAt: null }, data: { revokedAt: now } });
      return null;
    }
    if (session.revokedAt || session.expiresAt <= now || session.member.status !== "ACTIVE") return null;
    const successor = await tx.authSession.create({ data: {
      memberId: session.memberId, familyId: session.familyId, tokenHash: hashOpaqueToken(nextToken), expiresAt,
    } });
    await tx.authSession.update({ where: { id: session.id }, data: { revokedAt: now, replacedById: successor.id } });
    return { token: nextToken, expiresAt, memberId: session.memberId, familyId: session.familyId };
  });
}

export async function revokeSessionFamily(db: Store, token: string, now = new Date()) {
  const tokenHash = hashOpaqueToken(token);
  await db.$transaction(async (tx) => {
    const initial = await tx.authSession.findUnique({ where: { tokenHash }, select: { memberId: true } });
    if (!initial) return;
    await lockMember(tx, initial.memberId);
    const session = await tx.authSession.findUnique({ where: { tokenHash }, select: { memberId: true, familyId: true } });
    if (session) await tx.authSession.updateMany({ where: { ...session, revokedAt: null }, data: { revokedAt: now } });
  });
}
