import "server-only";

import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcrypt";

/** Normalize addresses before looking up or creating accounts. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** bcrypt truncates after 72 UTF-8 bytes; reject those passwords instead. */
export function isValidPassword(password: string): boolean {
  return Array.from(password).length >= 8 && Buffer.byteLength(password, "utf8") <= 72;
}

export async function hashPassword(password: string): Promise<string> {
  if (!isValidPassword(password)) throw new Error("Invalid password length");
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  if (!isValidPassword(password)) return false;
  return bcrypt.compare(password, passwordHash);
}

/** Generate an opaque token; only its digest belongs in authentication tables. */
export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

