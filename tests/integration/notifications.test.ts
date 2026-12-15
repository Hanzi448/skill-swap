import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createNotificationHandler } from "../../src/lib/server/notifications/handler";
import { processEventEmailBatch, queueSessionReminders } from "../../src/lib/server/email/event-outbox";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const suffix = randomUUID(), secret = randomBytes(32).toString("hex"), appUrl = "https://app.example.invalid";
const now = new Date("2035-01-01T00:00:00Z");
let db: PrismaClient, ids: string[], cookies: string[], proposalId: string, sessionId: string;
const request = (method: string, cookie = "", value?: unknown, origin = appUrl) => new Request(`${appUrl}/api/v1/notifications`, { method, headers: { cookie, origin }, ...(value ? { body: JSON.stringify(value) } : {}) });
describe("notifications and event delivery", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 8 }) });
    const members = await Promise.all(["a", "b"].map((name) => db.member.create({ data: { email: `notifications-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC" } })));
    ids = members.map((member) => member.id); cookies = [];
    for (const member of members) { const auth = await createSession(db, member.id, member.passwordHash); if (!auth) throw new Error("Auth fixture failed"); cookies.push(`ss_access=${await createAccessToken(member.id, auth.familyId, secret)}`); }
    const proposal = await db.proposal.create({ data: { memberAId: ids[0], memberBId: ids[1], status: "ACCEPTED", expiresAt: new Date("2036-01-01T00:00:00Z") } }); proposalId = proposal.id;
    const session = await db.session.create({ data: { proposalId, memberAId: ids[0], memberBId: ids[1], proposedById: ids[0], mode: "REMOTE", status: "CONFIRMED", startAt: new Date(now.getTime() + 2 * 60 * 60_000), endAt: new Date(now.getTime() + 3 * 60 * 60_000) } }); sessionId = session.id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.notification.deleteMany({ where: { memberId: { in: ids } } }); await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.session.deleteMany({ where: { proposalId } }); await db.proposal.deleteMany({ where: { id: proposalId } }); await db.member.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  });
  it("limits notifications and read changes to the authenticated account and checks origins", async () => {
    const item = await db.notification.create({ data: { memberId: ids[0], eventKey: `test/${suffix}`, type: "proposal.test", message: "Test" } });
    const deps = { db, secret, appUrl }, collection = createNotificationHandler("collection", deps), detail = createNotificationHandler("item", deps), preferences = createNotificationHandler("preferences", deps);
    expect((await collection(request("GET"))).status).toBe(401);
    expect((await detail(request("PATCH", cookies[1], { read: true }), item.id)).status).toBe(404);
    expect((await detail(request("PATCH", cookies[0], { read: true }, "https://evil.example"), item.id)).status).toBe(403);
    expect((await detail(request("PATCH", cookies[0], { read: true }), item.id)).status).toBe(200);
    expect((await db.notification.findUniqueOrThrow({ where: { id: item.id } })).readAt).not.toBeNull();
    expect((await preferences(request("PATCH", cookies[0], { reminderEmail: false, securityEmail: false }))).status).toBe(400);
    expect((await preferences(request("PATCH", cookies[0], { reminderEmail: false }))).status).toBe(200);
    expect((await (await collection(request("GET", cookies[1]))).json()).data).toHaveLength(0);
  });
  it("deduplicates reminders, honors preferences and suppresses stale versions", async () => {
    expect(await queueSessionReminders(db, 100, now)).toBe(2);
    expect(await queueSessionReminders(db, 100, now)).toBe(0);
    const messages: string[] = [];
    const transport = { send: async (message: { to: string }) => { messages.push(message.to); return { ok: true as const, providerId: "test" }; } };
    const first = await processEventEmailBatch(db, { transport, appUrl, limit: 5, now });
    expect(first.sent).toBe(1); expect(first.skipped).toBe(1); expect(messages).toHaveLength(1);
    const later = new Date(now.getTime() + 90 * 60_000);
    expect(await queueSessionReminders(db, 100, later)).toBe(2);
    await db.session.update({ where: { id: sessionId }, data: { version: { increment: 1 } } });
    const stale = await processEventEmailBatch(db, { transport, appUrl, limit: 5, now: later });
    expect(stale.skipped).toBe(2); expect(messages).toHaveLength(1);
  });
  it("retries transient delivery and eventually records final failure", async () => {
    await db.emailOutbox.create({ data: { memberId: ids[0], eventKey: `proposal/${suffix}`, template: "proposal.event", payload: { proposalId, message: "A proposal arrived." }, nextAttemptAt: now } });
    const transport = { send: async () => ({ ok: false as const, retryable: true, reason: "network_error" as const }) };
    for (let attempt = 0; attempt < 5; attempt++) await processEventEmailBatch(db, { transport, appUrl, limit: 5, now: new Date(now.getTime() + (2 ** attempt - 1) * 60_000) });
    const row = await db.emailOutbox.findUniqueOrThrow({ where: { memberId_eventKey: { memberId: ids[0], eventKey: `proposal/${suffix}` } } });
    expect(row.status).toBe("FAILED"); expect(row.attempts).toBe(5); expect(row.lastError).toBe("network_error");
  });
  it("suppresses optional review email without disabling essential exchange email", async () => {
    await db.notificationPreference.update({ where: { memberId: ids[0] }, data: { reviewEmail: false } });
    await db.emailOutbox.createMany({ data: [
      { memberId: ids[0], eventKey: `review/${suffix}`, template: "review.event", payload: { sessionId, message: "A review arrived." }, nextAttemptAt: now },
      { memberId: ids[0], eventKey: `exchange/${suffix}`, template: "session.event", payload: { sessionId, message: "Your session was confirmed." }, nextAttemptAt: now },
    ] });
    const messages: string[] = [];
    const result = await processEventEmailBatch(db, { transport: { send: async (message) => { messages.push(message.text); return { ok: true, providerId: "test" }; } }, appUrl, limit: 5, now });
    expect(result.sent).toBe(1); expect(result.skipped).toBe(1);
    expect(messages).toHaveLength(1); expect(messages[0]).toContain("Your session was confirmed.");
  });
});
