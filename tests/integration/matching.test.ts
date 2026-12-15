import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createMatchDetailHandler } from "../../src/lib/server/matching/detail";
import { createMatchListHandler } from "../../src/lib/server/matching/list";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const secret = randomBytes(32).toString("hex"), suffix = randomUUID();
let db: PrismaClient, viewerId: string, candidateId: string, otherId: string, tieId: string, suspendedId: string, categoryId: string, cookie: string;
const request = (session = cookie) => new Request("https://app.example.invalid/api/v1/matches/test", { headers: { cookie: session ?? "" } });

describe("match detail authorization and explanations", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
    const viewer = await db.member.create({ data: { email: `match-viewer-${suffix}@example.invalid`, name: "Viewer", passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date() } });
    const candidate = await db.member.create({ data: { email: `match-candidate-${suffix}@example.invalid`, name: "Candidate", passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date(), location: `City ${suffix}`, remoteOk: true } });
    const other = await db.member.create({ data: { email: `match-other-${suffix}@example.invalid`, name: "Other", passwordHash: "test-only", timezone: "UTC", location: `City ${suffix}`, onsiteOk: true } });
    const tie = await db.member.create({ data: { email: `match-tie-${suffix}@example.invalid`, name: "Tie", passwordHash: "test-only", timezone: "UTC", location: `City ${suffix}` } });
    const suspended = await db.member.create({ data: { email: `match-suspended-${suffix}@example.invalid`, name: "Suspended", passwordHash: "test-only", timezone: "UTC", location: `City ${suffix}`, status: "SUSPENDED", remoteOk: true } });
    viewerId = viewer.id; candidateId = candidate.id; otherId = other.id; tieId = tie.id; suspendedId = suspended.id;
    const session = await createSession(db, viewer.id, viewer.passwordHash);
    if (!session) throw new Error("Could not create test session.");
    cookie = `ss_access=${await createAccessToken(viewer.id, session.familyId, secret)}`;
    categoryId = (await db.skillCategory.create({ data: { name: `matching-${suffix}` } })).id;
    const skill = await db.skill.create({ data: { categoryId, name: "Example skill", status: "APPROVED" } });
    await db.memberSkill.createMany({ data: [
      { memberId: viewerId, skillId: skill.id, kind: "WANTED", proficiency: "BEGINNER" },
      { memberId: candidateId, skillId: skill.id, kind: "OFFERED", proficiency: "ADVANCED" },
    ] });
  });
  afterAll(async () => {
    if (!db) return;
    await db.memberSkill.deleteMany({ where: { memberId: { in: [viewerId, candidateId] } } });
    await db.skill.deleteMany({ where: { categoryId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.authSession.deleteMany({ where: { memberId: { in: [viewerId, candidateId] } } });
    await db.member.deleteMany({ where: { id: { in: [viewerId, candidateId, otherId, tieId, suspendedId] } } });
    await db.$disconnect();
  });
  it("limits detail to verified actors and active other members", async () => {
    const handler = createMatchDetailHandler(db, secret);
    expect((await handler(request(""), candidateId)).status).toBe(401);
    expect((await handler(request(), viewerId)).status).toBe(404);
    await db.member.update({ where: { id: viewerId }, data: { verifiedAt: null } });
    expect((await handler(request(), candidateId)).status).toBe(403);
    await db.member.update({ where: { id: viewerId }, data: { verifiedAt: new Date() } });
    await db.member.update({ where: { id: candidateId }, data: { status: "SUSPENDED" } });
    expect((await handler(request(), candidateId)).status).toBe(404);
    await db.member.update({ where: { id: candidateId }, data: { status: "ACTIVE" } });
    const response = await handler(request(), candidateId);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { data } = await response.json();
    expect(data.member).toEqual({ id: candidateId, name: "Candidate" });
    expect(data.score).toBe(35);
    expect(data.skill.viewerWants.shared[0]).toMatchObject({ name: "Example skill", offeredProficiency: "ADVANCED" });
    expect(JSON.stringify(data)).not.toContain("email");
  });
  it("filters optionally, ranks before pagination and excludes self and suspended members", async () => {
    const handler = createMatchListHandler(db, secret);
    const req = (query = "", session = cookie) => new Request(`https://app.example.invalid/api/v1/matches${query}`, { headers: { cookie: session } });
    expect((await handler(req("", ""))).status).toBe(401);
    await db.member.update({ where: { id: viewerId }, data: { verifiedAt: null } });
    expect((await handler(req())).status).toBe(403);
    await db.member.update({ where: { id: viewerId }, data: { verifiedAt: new Date() } });
    expect((await handler(req("?mode=UNKNOWN"))).status).toBe(400);
    expect((await handler(req("?page=1&page=2"))).status).toBe(400);
    const location = `location=${suffix.toUpperCase()}`;
    const all = await handler(req(`?${location}`));
    expect(all.headers.get("cache-control")).toBe("no-store");
    const body = await all.json();
    expect(body.meta.total).toBe(3);
    const tied = [otherId, tieId].sort();
    expect(body.data.map((item: { member: { id: string }; score: number }) => [item.member.id, item.score])).toEqual([[candidateId, 35], [tied[0], 0], [tied[1], 0]]);
    expect(JSON.stringify(body)).not.toContain("email");
    const page = await (await handler(req(`?${location}&limit=1&page=2`))).json();
    expect(page.data[0].member.id).toBe(tied[0]);
    const remote = await (await handler(req(`?${location}&mode=REMOTE`))).json();
    expect(remote.data.map((item: { member: { id: string } }) => item.member.id)).toEqual([candidateId]);
    const onsite = await (await handler(req(`?${location}&mode=ONSITE`))).json();
    expect(onsite.data.map((item: { member: { id: string } }) => item.member.id)).toEqual([otherId]);
  });
});
