import "server-only";

import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { hashOpaqueToken, hashPassword } from "./credentials";
import { lockMember } from "./sessions";

async function findUsableToken(tx: Prisma.TransactionClient, token: string, purpose: "VERIFY" | "RESET", now: Date) {
  const tokenHash = hashOpaqueToken(token);
  const initial = await tx.authToken.findUnique({ where: { tokenHash }, select: { memberId: true } });
  if (!initial) return null;
  await lockMember(tx, initial.memberId);
  const record = await tx.authToken.findUnique({ where: { tokenHash }, include: { member: { select: { status: true } } } });
  if (!record || record.purpose !== purpose || record.usedAt || record.expiresAt <= now || record.member.status !== "ACTIVE") return null;
  return record;
}

/** Every successful use invalidates other outstanding tokens for the same purpose. */
export async function verifyEmail(db: PrismaClient, token: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    const record = await findUsableToken(tx, token, "VERIFY", now);
    if (!record) return false;
    await tx.member.updateMany({ where: { id: record.memberId, verifiedAt: null }, data: { verifiedAt: now } });
    await tx.authToken.updateMany({ where: { memberId: record.memberId, purpose: "VERIFY", usedAt: null }, data: { usedAt: now } });
    return true;
  });
}

/** Password change, token consumption, and refresh-session revocation commit together. */
export async function resetPassword(db: PrismaClient, token: string, newPassword: string, now = new Date()) {
  const passwordHash = await hashPassword(newPassword);
  return db.$transaction(async (tx) => {
    const record = await findUsableToken(tx, token, "RESET", now);
    if (!record) return false;
    await tx.member.update({ where: { id: record.memberId }, data: { passwordHash } });
    await tx.authToken.updateMany({ where: { memberId: record.memberId, purpose: "RESET", usedAt: null }, data: { usedAt: now } });
    await tx.authSession.updateMany({ where: { memberId: record.memberId, revokedAt: null }, data: { revokedAt: now } });
    return true;
  });
}
