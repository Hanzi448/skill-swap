import "server-only";

import { isIP } from "node:net";
import type { PrismaClient } from "../../../generated/prisma/client";
import { emailInput, verifyInput } from "../../validation/auth";
import { consumeRateLimit } from "./rate-limit";

const minute = 60_000;
const hour = 60 * minute;

/** Fixed UTC-aligned windows. Every request, including successful ones, counts. */
export const authRateLimits = {
  login: { subject: "email", subjectLimit: 10, ipLimit: 50, windowMs: 15 * minute },
  register: { subject: "email", subjectLimit: 3, ipLimit: 20, windowMs: hour },
  "resend-verification": { subject: "email", subjectLimit: 3, ipLimit: 20, windowMs: hour },
  "forgot-password": { subject: "email", subjectLimit: 3, ipLimit: 20, windowMs: hour },
  verify: { subject: "token", subjectLimit: 10, ipLimit: 50, windowMs: 15 * minute },
  "reset-password": { subject: "token", subjectLimit: 10, ipLimit: 50, windowMs: 15 * minute },
} as const;

export type AuthRateLimitAction = keyof typeof authRateLimits;
export type AuthRateLimitDecision =
  | { allowed: true }
  | { allowed: false; reason: "invalid_input" }
  | { allowed: false; reason: "rate_limited"; retryAfterSeconds: number };

/** Only accept a single address obtained from a trusted platform/network adapter. */
function normalizeIp(ip: string): string {
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6 || ip.includes("%")) throw new Error("A trusted client IP address is required");
  const normalized = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  // IPv4-mapped IPv6 and IPv4 representations must share the same bucket.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mapped) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return normalized;
}

/** Call before any auth service. `ip` must never come from an untrusted forwarding header. */
export async function consumeAuthRateLimit(
  db: PrismaClient,
  input: { action: AuthRateLimitAction; ip: string; subject: unknown; secret: string; now?: Date },
): Promise<AuthRateLimitDecision> {
  const policy = authRateLimits[input.action];
  if (!policy) throw new Error("Unknown authentication rate-limit action");
  const now = input.now ?? new Date();
  const ip = normalizeIp(input.ip);
  const source = await consumeRateLimit(db, { scope: `auth:${input.action}:ip`, subject: ip, limit: policy.ipLimit, windowMs: policy.windowMs, secret: input.secret, now });
  if (!source.allowed) return { allowed: false, reason: "rate_limited", retryAfterSeconds: Math.max(1, Math.ceil((source.resetAt.getTime() - now.getTime()) / 1000)) };
  const parsed = policy.subject === "email" ? emailInput.safeParse({ email: input.subject }) : verifyInput.safeParse({ token: input.subject });
  if (!parsed.success) return { allowed: false, reason: "invalid_input" };
  const subject = "email" in parsed.data ? parsed.data.email : parsed.data.token;
  const identity = await consumeRateLimit(db, { scope: `auth:${input.action}:${policy.subject}`, subject, limit: policy.subjectLimit, windowMs: policy.windowMs, secret: input.secret, now });
  if (!identity.allowed) return { allowed: false, reason: "rate_limited", retryAfterSeconds: Math.max(1, Math.ceil((identity.resetAt.getTime() - now.getTime()) / 1000)) };
  return { allowed: true };
}
