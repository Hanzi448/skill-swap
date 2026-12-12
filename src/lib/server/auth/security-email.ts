import "server-only";

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { createOpaqueToken, hashOpaqueToken } from "./credentials";
import { lockMember } from "./sessions";

function encryptionKey(secret: string): Buffer {
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("JWT_SECRET must be at least 32 bytes");
  return Buffer.from(hkdfSync("sha256", secret, "skill-swap", "security-email-v1", 32));
}

/** Only the email worker should decrypt the token, immediately before delivery. */
export function decryptSecurityEmailToken(payload: string, secret: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Invalid security email payload");
  const [, iv, tag, ciphertext] = parts;
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

function encryptToken(token: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

/** Must be called within the transaction that owns the domain change. */
export async function queueSecurityEmailInTransaction(tx: Prisma.TransactionClient, memberId: string, purpose: "VERIFY" | "RESET", secret: string, now = new Date()) {
  const token = createOpaqueToken();
  const encryptedToken = encryptToken(token, secret);
  const expiresAt = new Date(now.getTime() + (purpose === "VERIFY" ? 24 * 60 : 30) * 60 * 1000);
  await lockMember(tx, memberId);
  const member = await tx.member.findUnique({ where: { id: memberId }, select: { status: true, verifiedAt: true } });
  if (!member || member.status !== "ACTIVE" || (purpose === "VERIFY" && member.verifiedAt)) return false;
  await tx.authToken.create({ data: { memberId, purpose, tokenHash: hashOpaqueToken(token), expiresAt } });
  await tx.emailOutbox.create({ data: {
    memberId, eventKey: randomUUID(), template: purpose === "VERIFY" ? "security.verify" : "security.reset",
    payload: { encryptedToken }, nextAttemptAt: now,
  } });
  return true;
}

/** Atomically queues a verification or reset email; delivery happens after commit. */
export async function queueSecurityEmail(db: PrismaClient, memberId: string, purpose: "VERIFY" | "RESET", secret: string, now = new Date()) {
  return db.$transaction((tx) => queueSecurityEmailInTransaction(tx, memberId, purpose, secret, now));
}
