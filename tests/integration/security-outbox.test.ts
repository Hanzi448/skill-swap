import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { queueSecurityEmail } from "../../src/lib/server/auth/security-email";
import { processSecurityEmailBatch } from "../../src/lib/server/email/security-outbox";
import { createSecurityJobHandler } from "../../src/lib/server/email/job-handler";
import type { DeliveryResult, EmailMessage } from "../../src/lib/server/email/transport";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const secret = "test secret for security email encryption";
let db: PrismaClient;
const ids: string[] = [];
async function member() {
  const row = await db.member.create({ data: { email: `${crypto.randomUUID()}@example.invalid`, name: "Test", passwordHash: "test-only", timezone: "UTC" } });
  ids.push(row.id);
  return row;
}

describe("security email outbox", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    await db.authToken.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("sends the committed email with a stable idempotency key and removes the encrypted payload", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "VERIFY", secret, now);
    const before = await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } });
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: true, providerId: "test-provider-id" }));
    const result = await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now });
    expect(result).toMatchObject({ processed: 1, sent: 1 });
    expect(send).toHaveBeenCalledOnce();
    const message = send.mock.calls[0][0];
    expect(message.to).toBe(user.email);
    expect(message.idempotencyKey).toBe(`security-email/${before.id}`);
    const link = new URL(message.text.match(/https:\/\/\S+/)![0]);
    expect(link.pathname).toBe("/verify-email");
    expect(link.search).toBe("");
    expect(new URLSearchParams(link.hash.slice(1)).get("token")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const after = await db.emailOutbox.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toMatchObject({ status: "SENT", providerId: "test-provider-id", attempts: 1, payload: {} });
  });

  it("leases work exclusively across concurrent workers", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "RESET", secret, now);
    let release!: (value: DeliveryResult) => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => { started = resolve; });
    const pending = new Promise<DeliveryResult>((resolve) => { release = resolve; });
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(() => { started(); return pending; });
    const options = { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now };
    const first = processSecurityEmailBatch(db, options);
    await began;
    expect((await processSecurityEmailBatch(db, options)).processed).toBe(0);
    release({ ok: true, providerId: "test-provider-id" });
    expect((await first).sent).toBe(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it("retries transient errors with backoff and fails after five attempts", async () => {
    const user = await member();
    const initial = new Date();
    await queueSecurityEmail(db, user.id, "VERIFY", secret, initial);
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: false, retryable: true, reason: "network_error" }));
    let now = initial;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now });
      expect(attempt < 5 ? result.retrying : result.failed).toBe(1);
      const row = await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } });
      expect(row.attempts).toBe(attempt);
      if (attempt < 5) {
        expect(row.status).toBe("PENDING");
        expect(row.nextAttemptAt.getTime() - now.getTime()).toBe(60_000 * 2 ** (attempt - 1));
        now = row.nextAttemptAt;
      } else {
        expect(row).toMatchObject({ status: "FAILED", lastError: "network_error", payload: {} });
      }
    }
    expect(new Set(send.mock.calls.map(([message]) => message.idempotencyKey)).size).toBe(1);
  });

  it("does not send expired tokens or process unrelated templates", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "RESET", secret, now);
    await db.emailOutbox.create({ data: { memberId: user.id, eventKey: crypto.randomUUID(), template: "other.event", payload: {}, nextAttemptAt: now } });
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: true, providerId: "unused" }));
    const result = await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 5, now: new Date(now.getTime() + 30 * 60_000) });
    expect(result).toMatchObject({ processed: 1, failed: 1 });
    expect(send).not.toHaveBeenCalled();
    expect((await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id, template: "other.event" } })).status).toBe("PENDING");
  });

  it("fails closed for invalid configuration and recovers expired leases", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "VERIFY", secret, now);
    const row = await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } });
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: true, providerId: "recovered" }));
    await expect(processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "http://remote.example", transport: { send }, limit: 1, now })).rejects.toThrow();
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
    await db.emailOutbox.update({ where: { id: row.id }, data: { status: "PROCESSING", attempts: 1, leaseUntil: new Date(now.getTime() - 1000) } });
    expect((await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now })).sent).toBe(1);
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: row.id } })).attempts).toBe(2);
  });

  it("prevents a worker with an expired lease from overwriting its successor", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "RESET", secret, now);
    let release!: (value: DeliveryResult) => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => { started = resolve; });
    const pending = new Promise<DeliveryResult>((resolve) => { release = resolve; });
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(() => {
      if (send.mock.calls.length === 1) { started(); return pending; }
      return Promise.resolve({ ok: true, providerId: "successor" });
    });
    const options = { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now };
    const first = processSecurityEmailBatch(db, options);
    await began;
    const second = await processSecurityEmailBatch(db, { ...options, now: new Date(now.getTime() + 120_001) });
    expect(second.sent).toBe(1);
    release({ ok: true, providerId: "stale" });
    expect((await first).lostLease).toBe(1);
    expect(send.mock.calls[0][0].idempotencyKey).toBe(send.mock.calls[1][0].idempotencyKey);
    expect((await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } })).providerId).toBe("successor");
  });

  it("does not retry permanent provider errors or send malformed payloads", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "VERIFY", secret, now);
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: false, retryable: false, reason: "provider_error" }));
    expect((await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now })).failed).toBe(1);
    const failed = await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } });
    expect(failed).toMatchObject({ status: "FAILED", attempts: 1, lastError: "provider_error", payload: {} });
    await queueSecurityEmail(db, user.id, "RESET", secret, now);
    await db.emailOutbox.updateMany({ where: { memberId: user.id, template: "security.reset" }, data: { payload: { encryptedToken: "corrupted" } } });
    expect((await processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now })).failed).toBe(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it("processes queued mail only through an authorized job request", async () => {
    const user = await member();
    const now = new Date();
    await queueSecurityEmail(db, user.id, "VERIFY", secret, now);
    const send = vi.fn<(message: EmailMessage) => Promise<DeliveryResult>>(async () => ({ ok: true, providerId: "authorized" }));
    const cronSecret = "a synthetic cron secret with 32 bytes";
    const handler = createSecurityJobHandler({ cronSecret, ready: () => true, runBatch: () => processSecurityEmailBatch(db, { memberId: user.id, secret, appUrl: "https://skills.example", transport: { send }, limit: 1, now }) });
    const url = "https://skills.example/api/v1/internal/jobs";
    expect((await handler(new Request(url))).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    expect((await handler(new Request(url, { headers: { authorization: `Bearer ${cronSecret}` } }))).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    expect((await db.emailOutbox.findFirstOrThrow({ where: { memberId: user.id } })).status).toBe("SENT");
  });
});
