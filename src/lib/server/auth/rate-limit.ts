import "server-only";

import { createHmac } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/client";

/** Policy is supplied explicitly by the caller; no thresholds are assumed. */
export async function consumeRateLimit(
  db: PrismaClient,
  input: { scope: string; subject: string; limit: number; windowMs: number; secret: string; now?: Date },
) {
  const { scope, subject, limit, windowMs, secret } = input;
  if (!scope || !subject || Buffer.byteLength(secret, "utf8") < 32 || !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new Error("Invalid rate-limit configuration");
  }
  const now = input.now ?? new Date();
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const expiresAt = new Date(windowStart.getTime() + windowMs);
  const keyHash = createHmac("sha256", secret).update(JSON.stringify([scope, subject])).digest("hex");
  const row = await db.rateLimit.upsert({
    where: { keyHash_windowStart: { keyHash, windowStart } },
    create: { keyHash, windowStart, expiresAt, count: 1 },
    update: { count: { increment: 1 } },
    select: { count: true },
  });
  return { allowed: row.count <= limit, remaining: Math.max(0, limit - row.count), resetAt: expiresAt };
}
