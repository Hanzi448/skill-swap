import { createHmac, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createOpaqueToken } from "../../src/lib/server/auth/credentials";
import { authRateLimits, consumeAuthRateLimit, type AuthRateLimitAction } from "../../src/lib/server/auth/rate-limit-policy";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const secret = randomBytes(32).toString("hex");
const email = `${crypto.randomUUID()}@example.invalid`;
const token = createOpaqueToken();
const now = new Date("2026-01-01T00:00:00Z");
const keys = new Set<string>();
let db: PrismaClient;

function track(action: AuthRateLimitAction, kind: "ip" | "email" | "token", subject: string) {
  const scope = `auth:${action}:${kind}`;
  keys.add(createHmac("sha256", secret).update(JSON.stringify([scope, subject])).digest("hex"));
}

describe("authentication rate-limit policy", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    await db.rateLimit.deleteMany({ where: { keyHash: { in: [...keys] } } });
    await db.$disconnect();
  });

  it("limits a normalized email across IPs, including concurrent attempts, and resets at the window boundary", async () => {
    const action = "login";
    track(action, "email", email);
    const attempts = Array.from({ length: 12 }, (_, i) => {
      const ip = `192.0.2.${i + 1}`;
      track(action, "ip", ip);
      return consumeAuthRateLimit(db, { action, ip, subject: ` ${email.toUpperCase()} `, secret, now });
    });
    const results = await Promise.all(attempts);
    expect(results.filter((result) => result.allowed)).toHaveLength(authRateLimits.login.subjectLimit);
    expect(results.filter((result) => !result.allowed)).toEqual(Array(2).fill({ allowed: false, reason: "rate_limited", retryAfterSeconds: 900 }));
    expect(await consumeAuthRateLimit(db, { action, ip: "192.0.2.1", subject: email, secret, now: new Date(now.getTime() + 15 * 60_000) })).toEqual({ allowed: true });
    const row = await db.rateLimit.findFirstOrThrow({ where: { keyHash: { in: [...keys] } } });
    expect(row.keyHash).not.toContain(email);
  });

  it("limits a single IP across accounts and counts malformed input", async () => {
    const action = "register";
    const ip = "198.51.100.42";
    track(action, "ip", ip);
    expect(await consumeAuthRateLimit(db, { action, ip, subject: "invalid email", secret, now })).toEqual({ allowed: false, reason: "invalid_input" });
    for (let i = 0; i < authRateLimits.register.ipLimit - 1; i++) {
      const subject = `${i}-${email}`;
      track(action, "email", subject);
      expect(await consumeAuthRateLimit(db, { action, ip, subject, secret, now })).toEqual({ allowed: true });
    }
    expect(await consumeAuthRateLimit(db, { action, ip, subject: email, secret, now })).toEqual({ allowed: false, reason: "rate_limited", retryAfterSeconds: 3600 });
  });

  it("limits token redemption independently of the sender's IP and other actions", async () => {
    const action = "verify";
    track(action, "token", token);
    for (let i = 0; i <= authRateLimits.verify.subjectLimit; i++) {
      const ip = `203.0.113.${i + 1}`;
      track(action, "ip", ip);
      const result = await consumeAuthRateLimit(db, { action, ip, subject: token, secret, now });
      expect(result.allowed).toBe(i < authRateLimits.verify.subjectLimit);
    }
    track("reset-password", "ip", "203.0.113.1");
    track("reset-password", "token", token);
    expect(await consumeAuthRateLimit(db, { action: "reset-password", ip: "203.0.113.1", subject: token, secret, now })).toEqual({ allowed: true });
  });

  it("shares an IP bucket between IPv4-mapped and ordinary IPv4 and rejects untrusted formats", async () => {
    const action = "forgot-password";
    const ip = "192.0.2.200";
    track(action, "ip", ip);
    for (let i = 0; i < authRateLimits[action].ipLimit; i++) {
      const subject = `${i}-${email}`;
      track(action, "email", subject);
      expect(await consumeAuthRateLimit(db, { action, ip: "::ffff:192.0.2.200", subject, secret, now })).toEqual({ allowed: true });
    }
    expect(await consumeAuthRateLimit(db, { action, ip, subject: email, secret, now })).toMatchObject({ allowed: false, reason: "rate_limited" });
    await expect(consumeAuthRateLimit(db, { action, ip: "192.0.2.1, 192.0.2.2", subject: email, secret, now })).rejects.toThrow("trusted client IP");
  });
});
