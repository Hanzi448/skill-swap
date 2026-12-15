import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createProposalHandler } from "../../src/lib/server/proposals/handler";
import { expireProposals } from "../../src/lib/server/proposals/service";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const secret = randomBytes(32).toString("hex"), suffix = randomUUID(), appUrl = "https://app.example.invalid";
let db: PrismaClient, memberA: string, memberB: string, outsider: string, categoryId: string, offered: string, requested: string;
const cookies: string[] = [];
const terms = () => ({ offeredSkillId: offered, requestedSkillId: requested, scope: "Learn together", durationMinutes: 60, mode: "REMOTE" });
const req = (method: string, cookie: string, input?: unknown, origin = appUrl) => new Request(`${appUrl}/api/v1/proposals`, { method, headers: { cookie, origin, "content-type": "application/json" }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });

describe("proposal transactions and API", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
    const members = await Promise.all(["a", "b", "outside"].map((name) => db.member.create({ data: { email: `proposal-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date(), remoteOk: true } })));
    [memberA, memberB, outsider] = members.map((member) => member.id);
    for (const member of members) {
      const session = await createSession(db, member.id, member.passwordHash);
      if (!session) throw new Error("Could not create fixture session");
      cookies.push(`ss_access=${await createAccessToken(member.id, session.familyId, secret)}`);
    }
    categoryId = (await db.skillCategory.create({ data: { name: `proposal-${suffix}` } })).id;
    offered = (await db.skill.create({ data: { categoryId, name: "Offer", status: "APPROVED" } })).id;
    requested = (await db.skill.create({ data: { categoryId, name: "Request", status: "APPROVED" } })).id;
    await db.memberSkill.createMany({ data: members.flatMap((member) => [
      { memberId: member.id, skillId: offered, kind: "OFFERED" as const, proficiency: "BEGINNER" as const },
      { memberId: member.id, skillId: requested, kind: "WANTED" as const, proficiency: "BEGINNER" as const },
    ]) });
    await db.availability.createMany({ data: members.map((member) => ({ memberId: member.id, weekday: 0, startMinute: 600, endMinute: 660 })) });
  });
  afterAll(async () => {
    if (!db) return;
    const ids = [memberA, memberB, outsider].filter(Boolean);
    await db.notification.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.session.deleteMany({ where: { memberAId: { in: ids } } });
    await db.proposal.updateMany({ where: { memberAId: { in: ids } }, data: { currentRevisionId: null } });
    await db.proposalRevision.deleteMany({ where: { proposal: { memberAId: { in: ids } } } });
    await db.proposal.deleteMany({ where: { memberAId: { in: ids } } });
    await db.availability.deleteMany({ where: { memberId: { in: ids } } });
    await db.memberSkill.deleteMany({ where: { memberId: { in: ids } } });
    await db.skill.deleteMany({ where: { categoryId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.authSession.deleteMany({ where: { memberId: { in: ids } } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  it("protects participant data and serializes stale counteroffers", async () => {
    const deps = { db, secret, appUrl }, collection = createProposalHandler("collection", deps), detail = createProposalHandler("detail", deps), action = createProposalHandler("actions", deps);
    expect((await collection(req("GET", ""))).status).toBe(401);
    expect((await collection(req("POST", cookies[0], { ...terms(), recipientId: memberB }, "https://bad.example.invalid"))).status).toBe(403);
    expect((await collection(req("POST", cookies[0], { ...terms(), recipientId: memberA }))).status).toBe(404);
    const created = await collection(req("POST", cookies[0], { ...terms(), recipientId: memberB }));
    expect(created.status).toBe(201);
    const proposal = (await created.json()).data;
    expect(new Date(proposal.expiresAt).getTime() - new Date(proposal.createdAt).getTime()).toBe(7 * 86400000);
    expect((await detail(req("GET", cookies[2]), proposal.id)).status).toBe(404);
    expect(JSON.stringify(proposal)).not.toContain("email");
    expect(await db.notification.count({ where: { memberId: memberB, entityId: proposal.id } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { memberId: memberB, template: "proposal.event" } })).toBe(1);
    expect((await action(req("POST", cookies[0], { action: "ACCEPT", expectedRevisionId: proposal.currentRevisionId }), proposal.id)).status).toBe(409);
    const counter = { action: "COUNTER", expectedRevisionId: proposal.currentRevisionId, terms: { ...terms(), scope: "Counter" } };
    const results = await Promise.all([action(req("POST", cookies[1], counter), proposal.id), action(req("POST", cookies[1], counter), proposal.id)]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
    const updated = (await (await detail(req("GET", cookies[0]), proposal.id)).json()).data;
    expect(updated.revisions).toHaveLength(2);
    expect(updated.revisions[0].scope).toBe("Learn together");
    expect(updated.expiresAt).toBe(proposal.expiresAt);
    expect((await action(req("POST", cookies[0], { action: "ACCEPT", expectedRevisionId: updated.currentRevisionId }), proposal.id)).status).toBe(200);
    expect((await action(req("POST", cookies[1], { action: "REJECT", expectedRevisionId: updated.currentRevisionId }), proposal.id)).status).toBe(409);
    const session = await db.session.create({ data: { proposalId: proposal.id, memberAId: memberA, memberBId: memberB, startAt: new Date("2027-01-01T10:00:00Z"), endAt: new Date("2027-01-01T11:00:00Z"), mode: "REMOTE", proposedById: memberA, status: "COMPLETED" } });
    expect((await action(req("POST", cookies[0], { action: "CANCEL", expectedRevisionId: updated.currentRevisionId }), proposal.id)).status).toBe(409);
    await db.session.update({ where: { id: session.id }, data: { status: "CONFIRMED" } });
    expect((await action(req("POST", cookies[0], { action: "CANCEL", expectedRevisionId: updated.currentRevisionId }), proposal.id)).status).toBe(200);
    expect((await db.session.findUniqueOrThrow({ where: { id: session.id } })).status).toBe("CANCELLED");
  });
  it("treats the deadline as expired and persists expiry on attempted action", async () => {
    const deps = { db, secret, appUrl }, collection = createProposalHandler("collection", deps), detail = createProposalHandler("detail", deps), action = createProposalHandler("actions", deps);
    const proposal = (await (await collection(req("POST", cookies[0], { ...terms(), recipientId: memberB }))).json()).data;
    await db.proposal.update({ where: { id: proposal.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await (await detail(req("GET", cookies[1]), proposal.id)).json()).data.status).toBe("EXPIRED");
    expect((await action(req("POST", cookies[1], { action: "ACCEPT", expectedRevisionId: proposal.currentRevisionId }), proposal.id)).status).toBe(409);
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe("EXPIRED");
    const second = (await (await collection(req("POST", cookies[0], { ...terms(), recipientId: memberB }))).json()).data;
    await db.proposal.update({ where: { id: second.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await expireProposals(db, 1, new Date(), second.id)).toBe(1);
    expect((await db.proposal.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("EXPIRED");
  });
  it("allows only the current author to withdraw a pending proposal", async () => {
    const deps = { db, secret, appUrl }, collection = createProposalHandler("collection", deps), action = createProposalHandler("actions", deps);
    const created = await collection(req("POST", cookies[0], { ...terms(), recipientId: memberB }));
    expect(created.status).toBe(201);
    const proposal = (await created.json()).data;
    const withdraw = { action: "WITHDRAW", expectedRevisionId: proposal.currentRevisionId };
    expect((await action(req("POST", cookies[1], withdraw), proposal.id)).status).toBe(409);
    expect((await action(req("POST", cookies[2], withdraw), proposal.id)).status).toBe(404);
    expect((await action(req("POST", cookies[0], withdraw), proposal.id)).status).toBe(200);
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe("WITHDRAWN");
    expect((await action(req("POST", cookies[0], withdraw), proposal.id)).status).toBe(409);
  });
});
