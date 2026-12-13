import "server-only";

import type { PrismaClient } from "../../../generated/prisma/client";
import { z } from "zod";
import { hashOpaqueToken } from "../auth/credentials";
import { decryptSecurityEmailToken } from "../auth/security-email";
import type { DeliveryResult, EmailMessage } from "./transport";

const templates = ["security.verify", "security.reset"] as const;
const maxAttempts = 5;
const leaseMs = 2 * 60_000;
const payloadSchema = z.strictObject({ encryptedToken: z.string().min(1).max(1024) });
type Transport = { send(message: EmailMessage): Promise<DeliveryResult> };

function securityUrl(appUrl: string, template: string, token: string) {
  const base = new URL(appUrl);
  if (base.username || base.password || !["http:", "https:"].includes(base.protocol)) throw new Error("Invalid APP_URL");
  if (base.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw new Error("APP_URL requires HTTPS");
  const url = new URL(template === "security.verify" ? "/verify-email" : "/reset-password", base);
  // Fragments are not sent in HTTP requests or Referer headers.
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

/** Claims one committed outbox item. Sending happens outside this transaction. */
async function claim(db: PrismaClient, now: Date, memberId?: string) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "EmailOutbox"
      WHERE template IN ('security.verify', 'security.reset')
        AND (${memberId ?? null}::text IS NULL OR "memberId" = ${memberId ?? null}::text)
        AND ((status = 'PENDING' AND "nextAttemptAt" <= ${now})
          OR (status = 'PROCESSING' AND "leaseUntil" <= ${now}))
      ORDER BY "nextAttemptAt", id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `;
    if (!rows.length) return null;
    const row = await tx.emailOutbox.findUniqueOrThrow({ where: { id: rows[0].id } });
    if (row.attempts >= maxAttempts) {
      await tx.emailOutbox.update({ where: { id: row.id }, data: { status: "FAILED", leaseUntil: null, lastError: "delivery_attempts_exhausted", payload: {} } });
      return { exhausted: true as const };
    }
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const claimed = await tx.emailOutbox.update({ where: { id: row.id }, data: { status: "PROCESSING", attempts: { increment: 1 }, leaseUntil } });
    return { exhausted: false as const, row: claimed, leaseUntil };
  });
}

/** Bounded security-email worker. The caller controls when and where it runs. */
export async function processSecurityEmailBatch(db: PrismaClient, options: {
  secret: string; appUrl: string; transport: Transport; limit: number; now?: Date; memberId?: string;
}) {
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 5) throw new Error("Invalid batch size");
  if (Buffer.byteLength(options.secret, "utf8") < 32) throw new Error("JWT_SECRET must be at least 32 bytes");
  // Validate configuration before changing any outbox rows.
  securityUrl(options.appUrl, templates[0], "validation");
  const counts = { processed: 0, sent: 0, failed: 0, retrying: 0, lostLease: 0 };
  for (let i = 0; i < options.limit; i++) {
    const now = options.now ?? new Date();
    const item = await claim(db, now, options.memberId);
    if (!item) break;
    counts.processed++;
    if (item.exhausted) { counts.failed++; continue; }
    const { row, leaseUntil } = item;
    const where = { id: row.id, status: "PROCESSING" as const, leaseUntil };
    const fail = async (reason: string) => db.emailOutbox.updateMany({ where, data: { status: "FAILED", leaseUntil: null, lastError: reason, payload: {} } });
    let token: string;
    try {
      const payload = payloadSchema.parse(row.payload);
      token = decryptSecurityEmailToken(payload.encryptedToken, options.secret);
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Invalid token");
    } catch {
      const result = await fail("invalid_security_payload");
      if (result.count) counts.failed++; else counts.lostLease++;
      continue;
    }
    const purpose = row.template === "security.verify" ? "VERIFY" : "RESET";
    const authToken = await db.authToken.findUnique({ where: { tokenHash: hashOpaqueToken(token) }, include: { member: { select: { email: true, status: true, verifiedAt: true } } } });
    const sendTime = options.now ?? new Date();
    if (sendTime >= leaseUntil) { counts.lostLease++; continue; }
    if (!authToken || authToken.memberId !== row.memberId || authToken.purpose !== purpose || authToken.usedAt || authToken.expiresAt <= sendTime || authToken.member.status !== "ACTIVE" || (purpose === "VERIFY" && authToken.member.verifiedAt)) {
      const result = await fail("security_token_unavailable");
      if (result.count) counts.failed++; else counts.lostLease++;
      continue;
    }
    const link = securityUrl(options.appUrl, row.template, token);
    const isVerify = purpose === "VERIFY";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<DeliveryResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, retryable: true, reason: "network_error" }), 8_000);
    });
    const sending = Promise.resolve().then(() => options.transport.send({
      to: authToken.member.email,
      subject: isVerify ? "Verify your SkillSwap email" : "Reset your SkillSwap password",
      text: `${isVerify ? "Verify your email" : "Reset your password"} using this link:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
      idempotencyKey: `security-email/${row.id}`,
    })).catch((): DeliveryResult => ({ ok: false, retryable: true, reason: "network_error" }));
    const delivery = await Promise.race([sending, timeout]);
    clearTimeout(timer);
    let updated;
    if (delivery.ok) {
      updated = await db.emailOutbox.updateMany({ where, data: { status: "SENT", leaseUntil: null, providerId: delivery.providerId, lastError: null, payload: {} } });
      if (updated.count) counts.sent++; else counts.lostLease++;
    } else if (delivery.retryable && row.attempts < maxAttempts) {
      const nextAttemptAt = new Date(now.getTime() + 60_000 * 2 ** (row.attempts - 1));
      updated = await db.emailOutbox.updateMany({ where, data: { status: "PENDING", leaseUntil: null, nextAttemptAt, lastError: delivery.reason } });
      if (updated.count) counts.retrying++; else counts.lostLease++;
    } else {
      updated = await fail(delivery.reason);
      if (updated.count) counts.failed++; else counts.lostLease++;
    }
  }
  return counts;
}
