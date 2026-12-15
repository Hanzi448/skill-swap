import "server-only";

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/client";
import { emailInput, loginInput, registerInput } from "../../validation/auth";
import { createOpaqueToken, hashOpaqueToken, hashPassword, verifyPassword } from "./credentials";
import { queueSecurityEmail, queueSecurityEmailInTransaction } from "./security-email";
import { createSession, lockMember } from "./sessions";

// Cost-matched dummy verification avoids a cheap account-existence check on login.
let dummyHash: Promise<string> | undefined;
function dummyPasswordHash() {
  dummyHash ??= hashPassword("skill-swap-dummy-password");
  return dummyHash;
}

/** Always returns the same result for a new or already registered email. */
export async function registerAccount(db: PrismaClient, input: unknown, secret: string, now = new Date()): Promise<void> {
  const { name, email, password } = registerInput.parse(input);
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const id = randomUUID();
    const created = await tx.member.createMany({ data: [{ id, name, email, passwordHash, timezone: "UTC" }], skipDuplicates: true });
    if (created.count) await queueSecurityEmailInTransaction(tx, id, "VERIFY", secret, now);
  });
}

/** The caller must apply the approved email and IP limits before invoking this. */
export async function loginAccount(db: PrismaClient, input: unknown, now = new Date()) {
  const { email, password } = loginInput.parse(input);
  const member = await db.member.findUnique({ where: { email } });
  const valid = await verifyPassword(password, member?.passwordHash ?? await dummyPasswordHash());
  if (!valid || !member || member.status !== "ACTIVE") return null;
  const session = await createSession(db, member.id, member.passwordHash, now);
  if (!session) return null;
  return { session, account: { id: member.id, name: member.name, email: member.email, role: member.role, verifiedAt: member.verifiedAt } };
}

/** Separate short-lived session usable only for an account's suspension appeals. */
export async function loginForSuspensionAppeal(db: PrismaClient, input: unknown, now = new Date()) {
  const { email, password } = loginInput.parse(input);
  const member = await db.member.findUnique({ where: { email } });
  const valid = await verifyPassword(password, member?.passwordHash ?? await dummyPasswordHash());
  if (!valid || !member || member.status !== "SUSPENDED") return null;
  const familyId = randomUUID(), expiresAt = new Date(now.getTime() + 15 * 60_000);
  const created = await db.$transaction(async (tx) => {
    await lockMember(tx, member.id);
    const current = await tx.member.findUnique({ where: { id: member.id }, select: { status: true, passwordHash: true } });
    if (current?.status !== "SUSPENDED" || current.passwordHash !== member.passwordHash) return false;
    await tx.authSession.create({ data: { memberId: member.id, familyId, tokenHash: hashOpaqueToken(createOpaqueToken()), expiresAt } });
    return true;
  });
  return created ? { memberId: member.id, familyId, expiresAt } : null;
}

/** No result distinguishes missing, suspended, or already verified accounts. */
export async function requestSecurityEmail(db: PrismaClient, input: unknown, purpose: "VERIFY" | "RESET", secret: string, now = new Date()): Promise<void> {
  const { email } = emailInput.parse(input);
  const member = await db.member.findUnique({ where: { email }, select: { id: true } });
  if (member) await queueSecurityEmail(db, member.id, purpose, secret, now);
}
