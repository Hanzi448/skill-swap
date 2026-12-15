import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createOpaqueToken, hashOpaqueToken, verifyPassword } from "../../src/lib/server/auth/credentials";
import { resetPassword, verifyEmail } from "../../src/lib/server/auth/account-tokens";
import { consumeRateLimit } from "../../src/lib/server/auth/rate-limit";
import { createSession, revokeSessionFamily, rotateSession } from "../../src/lib/server/auth/sessions";
import { decryptSecurityEmailToken, queueSecurityEmail } from "../../src/lib/server/auth/security-email";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

let db: PrismaClient;
const memberIds: string[] = [];
const rateScopes: string[] = [];
const secret = "a secure test secret at least 32 bytes";
async function member() {
  const row = await db.member.create({ data: {
    email: `${crypto.randomUUID()}@example.invalid`, passwordHash: "test-only", name: "Test", timezone: "UTC",
  } });
  memberIds.push(row.id);
  return row;
}

describe("authentication persistence", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    await db.authSession.deleteMany({ where: { memberId: { in: memberIds } } });
    await db.authToken.deleteMany({ where: { memberId: { in: memberIds } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: memberIds } } });
    await db.member.deleteMany({ where: { id: { in: memberIds } } });
    // Rate-limit subjects are unique test scopes; compute their keys through the same HMAC format.
    const { createHmac } = await import("node:crypto");
    const keys = rateScopes.map((scope) => createHmac("sha256", secret).update(JSON.stringify([scope, "test-subject"])).digest("hex"));
    await db.rateLimit.deleteMany({ where: { keyHash: { in: keys } } });
    await db.$disconnect();
  });

  it("rotates hashed refresh tokens and revokes the family on replay", async () => {
    const user = await member();
    const first = (await createSession(db, user.id, user.passwordHash))!;
    const stored = await db.authSession.findUniqueOrThrow({ where: { tokenHash: hashOpaqueToken(first.token) } });
    expect(stored.tokenHash).not.toBe(first.token);
    const next = (await rotateSession(db, first.token))!;
    expect(next.token).not.toBe(first.token);
    expect(await rotateSession(db, first.token)).toBeNull();
    expect(await rotateSession(db, next.token)).toBeNull();
  });

  it("serializes concurrent rotation and revokes the winner on replay", async () => {
    const user = await member();
    const first = (await createSession(db, user.id, user.passwordHash))!;
    const results = await Promise.all([rotateSession(db, first.token), rotateSession(db, first.token)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await rotateSession(db, results.find((r) => r !== null)!.token)).toBeNull();
  });

  it("rejects expired and suspended sessions and revokes on logout", async () => {
    const user = await member();
    const now = new Date("2026-01-01T00:00:00Z");
    const expired = (await createSession(db, user.id, user.passwordHash, now))!;
    expect(await rotateSession(db, expired.token, new Date("2026-01-08T00:00:00Z"))).toBeNull();
    const active = (await createSession(db, user.id, user.passwordHash))!;
    await revokeSessionFamily(db, active.token);
    expect(await rotateSession(db, active.token)).toBeNull();
    const suspended = (await createSession(db, user.id, user.passwordHash))!;
    await db.member.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
    expect(await rotateSession(db, suspended.token)).toBeNull();
    expect(await createSession(db, user.id, user.passwordHash)).toBeNull();
  });

  it("counts concurrent attempts atomically without persisting the subject", async () => {
    const scope = crypto.randomUUID();
    rateScopes.push(scope);
    const input = { scope, subject: "test-subject", limit: 2, windowMs: 60_000, secret, now: new Date("2026-01-01T00:00:00Z") };
    const results = await Promise.all(Array.from({ length: 5 }, () => consumeRateLimit(db, input)));
    expect(results.filter((r) => r.allowed)).toHaveLength(2);
    expect(results.map((r) => r.remaining).sort()).toEqual([0, 0, 0, 0, 1]);
    expect((await consumeRateLimit(db, { ...input, now: new Date("2026-01-01T00:01:00Z") })).allowed).toBe(true);
  });

  it("uses verification tokens once and rejects expired tokens", async () => {
    const user = await member();
    const token = createOpaqueToken();
    const now = new Date();
    await db.authToken.create({ data: { memberId: user.id, purpose: "VERIFY", tokenHash: hashOpaqueToken(token), expiresAt: new Date(now.getTime() + 10000) } });
    const results = await Promise.all([verifyEmail(db, token, now), verifyEmail(db, token, now)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await db.member.findUniqueOrThrow({ where: { id: user.id } })).verifiedAt).toEqual(now);
    const expired = createOpaqueToken();
    await db.authToken.create({ data: { memberId: user.id, purpose: "VERIFY", tokenHash: hashOpaqueToken(expired), expiresAt: now } });
    expect(await verifyEmail(db, expired, now)).toBe(false);
  });

  it("resets the password once and revokes every refresh session", async () => {
    const user = await member();
    const session = (await createSession(db, user.id, user.passwordHash))!;
    const token = createOpaqueToken();
    await db.authToken.create({ data: { memberId: user.id, purpose: "RESET", tokenHash: hashOpaqueToken(token), expiresAt: new Date(Date.now() + 10000) } });
    expect(await resetPassword(db, token, "replacement password")).toBe(true);
    expect(await verifyPassword("replacement password", (await db.member.findUniqueOrThrow({ where: { id: user.id } })).passwordHash)).toBe(true);
    expect(await rotateSession(db, session.token)).toBeNull();
    expect(await createSession(db, user.id, user.passwordHash)).toBeNull();
    expect(await resetPassword(db, token, "another password")).toBe(false);
  });

  it("queues an encrypted security token atomically for later email delivery", async () => {
    const user = await member();
    const now = new Date();
    expect(await queueSecurityEmail(db, user.id, "VERIFY", secret, now)).toBe(true);
    const outbox = await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } });
    expect(outbox.template).toBe("security.verify");
    const payload = outbox.payload as { encryptedToken: string };
    const token = decryptSecurityEmailToken(payload.encryptedToken, secret);
    expect(payload.encryptedToken).not.toContain(token);
    expect(() => decryptSecurityEmailToken(payload.encryptedToken, "wrong secret that is at least 32 bytes long")).toThrow();
    const record = await db.authToken.findUniqueOrThrow({ where: { tokenHash: hashOpaqueToken(token) } });
    expect(record.expiresAt.getTime() - now.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(await verifyEmail(db, token, now)).toBe(true);
    expect(await queueSecurityEmail(db, user.id, "VERIFY", secret, now)).toBe(false);
    expect(await queueSecurityEmail(db, user.id, "RESET", secret, now)).toBe(true);
    const reset = await db.authToken.findFirstOrThrow({ where: { memberId: user.id, purpose: "RESET" } });
    expect(reset.expiresAt.getTime() - now.getTime()).toBe(30 * 60 * 1000);
  });
});
