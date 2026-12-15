import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createSessionHandler } from "../../src/lib/server/sessions/handler";
import { actOnReschedule, actOnSession, createScheduledSession, requestReschedule, SessionError } from "../../src/lib/server/sessions/service";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const suffix = randomUUID(), secret = randomBytes(32).toString("hex"), appUrl = "https://app.example.invalid";
const now = new Date("2030-01-01T00:00:00Z"), startAt = "2030-01-07T10:00:00.000Z";
let db: PrismaClient, ids: string[], skillId: string, categoryId: string;
const cookies: string[] = [], proposalIds: string[] = [];
async function proposal(a: string, b: string) {
  const root = await db.proposal.create({ data: { memberAId: a, memberBId: b, status: "ACCEPTED", expiresAt: new Date("2031-01-01T00:00:00Z"), acceptedAt: now } });
  proposalIds.push(root.id);
  const revision = await db.proposalRevision.create({ data: { proposalId: root.id, sequence: 1, authorId: a, offeredSkillId: skillId, requestedSkillId: skillId, scope: "Practice", durationMinutes: 60, mode: "REMOTE" } });
  await db.proposal.update({ where: { id: root.id }, data: { currentRevisionId: revision.id } });
  return root.id;
}
const details = (proposalId: string, start = startAt) => ({ proposalId, startAt: start, meetingLink: "https://example.invalid/meeting" });
const http = (method: string, cookie = "", body?: unknown, origin = appUrl) => new Request(`${appUrl}/api/v1/sessions`, { method, headers: { cookie, origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

describe("session scheduling", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 8, connectionTimeoutMillis: 5000 }) });
    const members = await Promise.all(["a", "b", "c", "outside"].map((name) => db.member.create({ data: { email: `session-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date(), remoteOk: true } })));
    ids = members.map((member) => member.id);
    for (const member of members) {
      const auth = await createSession(db, member.id, member.passwordHash);
      if (!auth) throw new Error("Fixture authentication failed");
      cookies.push(`ss_access=${await createAccessToken(member.id, auth.familyId, secret)}`);
    }
    await db.availability.createMany({ data: ids.flatMap((memberId) => Array.from({ length: 7 }, (_, weekday) => ({ memberId, weekday, startMinute: 0, endMinute: 1440 }))) });
    categoryId = (await db.skillCategory.create({ data: { name: `session-${suffix}` } })).id;
    skillId = (await db.skill.create({ data: { categoryId, name: "Practice", status: "APPROVED" } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.notification.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.rescheduleRequest.deleteMany({ where: { session: { proposalId: { in: proposalIds } } } });
    await db.session.deleteMany({ where: { proposalId: { in: proposalIds } } });
    await db.proposal.updateMany({ where: { id: { in: proposalIds } }, data: { currentRevisionId: null } });
    await db.proposalRevision.deleteMany({ where: { proposalId: { in: proposalIds } } });
    await db.proposal.deleteMany({ where: { id: { in: proposalIds } } });
    await db.skill.deleteMany({ where: { id: skillId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("serializes simultaneous confirmations, permits adjacency and preserves the old booking after a reschedule clash", async () => {
    const [p1, p2, p3] = await Promise.all([proposal(ids[0], ids[1]), proposal(ids[0], ids[2]), proposal(ids[0], ids[2])]);
    const first = await createScheduledSession(db, ids[0], details(p1), now);
    const second = await createScheduledSession(db, ids[0], details(p2), now);
    expect((await createScheduledSession(db, ids[0], details(p1), now)).id).toBe(first.id);
    const result = await Promise.allSettled([
      actOnSession(db, ids[1], first.id, { action: "CONFIRM", expectedVersion: 1 }, now),
      actOnSession(db, ids[2], second.id, { action: "CONFIRM", expectedVersion: 1 }, now),
    ]);
    expect(result.filter((entry) => entry.status === "fulfilled")).toHaveLength(1);
    const loser = result.find((entry) => entry.status === "rejected");
    expect(loser?.status === "rejected" && loser.reason).toMatchObject({ kind: "CLASH" });
    const winner = result.find((entry) => entry.status === "fulfilled");
    if (!winner || winner.status !== "fulfilled") throw new Error("No confirmed session");
    const adjacent = await createScheduledSession(db, ids[0], details(p3, "2030-01-07T11:00:00.000Z"), now);
    await actOnSession(db, ids[2], adjacent.id, { action: "CONFIRM", expectedVersion: 1 }, now);
    const pending = await requestReschedule(db, ids[0], adjacent.id, { startAt, meetingLink: "https://example.invalid/new", expectedVersion: 2 }, now);
    await expect(actOnReschedule(db, ids[2], adjacent.id, pending.reschedules[0].id, { action: "ACCEPT", expectedVersion: 2 }, now)).rejects.toMatchObject({ kind: "CLASH" });
    const still = await db.session.findUniqueOrThrow({ where: { id: adjacent.id } });
    expect(still.startAt.toISOString()).toBe("2030-01-07T11:00:00.000Z");
    expect(still.status).toBe("CONFIRMED");
    await actOnSession(db, ids[0], winner.value.id, { action: "CANCEL", expectedVersion: 2 }, now);
    const moved = await actOnReschedule(db, ids[2], adjacent.id, pending.reschedules[0].id, { action: "ACCEPT", expectedVersion: 2 }, now);
    expect(moved.startAt.toISOString()).toBe(startAt);
    expect(moved.version).toBe(3);
    await expect(actOnSession(db, ids[0], adjacent.id, { action: "COMPLETE", expectedVersion: 3 }, now)).rejects.toBeInstanceOf(SessionError);
    const after = new Date("2030-01-07T11:00:00Z");
    const half = await actOnSession(db, ids[0], adjacent.id, { action: "COMPLETE", expectedVersion: 3 }, after);
    expect(half.status).toBe("CONFIRMED");
    expect((await actOnSession(db, ids[0], adjacent.id, { action: "COMPLETE", expectedVersion: 3 }, after)).version).toBe(4);
    const complete = await actOnSession(db, ids[2], adjacent.id, { action: "COMPLETE", expectedVersion: 4 }, after);
    expect(complete.status).toBe("COMPLETED");
    expect(complete.confirmedAAt).toBeTruthy(); expect(complete.confirmedBAt).toBeTruthy();
    expect(await db.notification.count({ where: { entityId: adjacent.id } })).toBe(await db.emailOutbox.count({ where: { eventKey: { startsWith: `session/${adjacent.id}/` } } }));
  });

  it("enforces availability, ownership, authentication and request origin", async () => {
    const p = await proposal(ids[1], ids[2]);
    await db.availability.deleteMany({ where: { memberId: ids[2] } });
    await expect(createScheduledSession(db, ids[1], details(p), now)).rejects.toMatchObject({ kind: "UNAVAILABLE" });
    const collection = createSessionHandler("collection", { db, secret, appUrl });
    expect((await collection(http("GET"))).status).toBe(401);
    expect((await collection(http("POST", cookies[1], details(p), "https://other.example.invalid"))).status).toBe(403);
    const detail = createSessionHandler("detail", { db, secret, appUrl });
    const session = await db.session.findFirstOrThrow({ where: { memberAId: ids[0] } });
    expect((await detail(http("GET", cookies[3]), session.id)).status).toBe(404);
    for (const route of ["actions", "reschedules", "reschedule-actions"] as const) {
      const handler = createSessionHandler(route, { db, secret, appUrl });
      const payload = route === "actions" ? { action: "CANCEL", expectedVersion: 1 } : route === "reschedules" ? { startAt, meetingLink: "https://example.invalid", expectedVersion: 1 } : { action: "ACCEPT", expectedVersion: 1 };
      expect((await handler(http("POST", "", payload), session.id, randomUUID())).status).toBe(401);
      expect((await handler(http("POST", cookies[3], payload), session.id, randomUUID())).status).toBe(404);
      expect((await handler(http("POST", cookies[0], payload, "https://other.example.invalid"), session.id, randomUUID())).status).toBe(403);
    }
  });

  it("checks both occurrences of a repeated daylight-saving hour", async () => {
    const p = await proposal(ids[1], ids[3]);
    await db.member.update({ where: { id: ids[1] }, data: { timezone: "America/New_York" } });
    await db.availability.deleteMany({ where: { memberId: ids[1] } });
    await db.availability.create({ data: { memberId: ids[1], weekday: 6, startMinute: 60, endMinute: 120 } });
    const before = new Date("2026-10-01T00:00:00Z");
    await expect(createScheduledSession(db, ids[1], details(p, "2026-11-01T06:30:00.000Z"), before)).rejects.toMatchObject({ kind: "UNAVAILABLE" });
    const repeated = await createScheduledSession(db, ids[1], details(p, "2026-11-01T05:30:00.000Z"), before);
    expect(repeated.endAt.toISOString()).toBe("2026-11-01T06:30:00.000Z");
    const stored = await db.$queryRaw<{ start: string }[]>`SELECT ("startAt" AT TIME ZONE 'UTC')::text AS start FROM "Session" WHERE id = ${repeated.id}`;
    expect(stored[0].start).toBe("2026-11-01 05:30:00");
  });
});
