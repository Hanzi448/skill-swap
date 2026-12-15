import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createMarketplaceHandler } from "../../src/lib/server/marketplace/handler";
import { createMemberDiscoveryHandler } from "../../src/lib/server/marketplace/discovery";
import { availableMemberIds } from "../../src/lib/server/marketplace/availability-search";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const secret = randomBytes(32).toString("hex"), origin = "https://app.example.invalid", suffix = randomUUID();
let db: PrismaClient, memberId: string, otherId: string, categoryId: string, skillId: string, pendingId: string, cookie: string, otherCookie: string;
const createdPosts: string[] = [];
function request(method: string, body?: unknown, session = cookie, requestOrigin = origin, query = "") {
  return new Request(`${origin}/api/v1/test${query}`, { method, headers: { origin: requestOrigin, cookie: session ?? "", "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
function handler(action: Parameters<typeof createMarketplaceHandler>[0]) { return createMarketplaceHandler(action, { db, secret, appUrl: origin }); }
function valid() { return { skillId, kind: "OFFER", title: `Learn ${suffix}`, scope: "Practice together", durationMinutes: 60, mode: "REMOTE", location: null, expiresAt: null }; }

describe("marketplace posts and bookmarks", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
    const [member, other] = await Promise.all(["owner", "other"].map((label) => db.member.create({ data: { email: `${label}-${suffix}@example.invalid`, name: label, passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date() } })));
    memberId = member.id; otherId = other.id;
    const sessions = await Promise.all([createSession(db, memberId, member.passwordHash), createSession(db, otherId, other.passwordHash)]);
    if (!sessions[0] || !sessions[1]) throw new Error("Could not create test sessions.");
    cookie = `ss_access=${await createAccessToken(memberId, sessions[0].familyId, secret)}`;
    otherCookie = `ss_access=${await createAccessToken(otherId, sessions[1].familyId, secret)}`;
    categoryId = (await db.skillCategory.create({ data: { name: `market-${suffix}` } })).id;
    skillId = (await db.skill.create({ data: { categoryId, name: `approved-${suffix}`, status: "APPROVED" } })).id;
    pendingId = (await db.skill.create({ data: { categoryId, name: `pending-${suffix}`, status: "PENDING" } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.bookmark.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.servicePost.deleteMany({ where: { id: { in: createdPosts } } });
    await db.memberSkill.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.availability.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.portfolioItem.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.skill.deleteMany({ where: { categoryId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.authSession.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.member.deleteMany({ where: { id: { in: [memberId, otherId] } } });
    await db.$disconnect();
  });
  it("validates input and requires a verified actor and same origin", async () => {
    expect((await handler("posts")(request("POST", valid(), ""))).status).toBe(401);
    expect((await handler("posts")(request("POST", valid(), cookie, "https://attacker.invalid"))).status).toBe(403);
    for (const input of [{ ...valid(), durationMinutes: 14 }, { ...valid(), title: "<script>" }, { ...valid(), mode: "ONSITE" }, { ...valid(), imageKey: "unapproved" }]) expect((await handler("posts")(request("POST", input))).status).toBe(400);
    expect((await handler("posts")(request("POST", { ...valid(), skillId: pendingId }))).status).toBe(404);
    await db.member.update({ where: { id: memberId }, data: { verifiedAt: null } });
    expect((await handler("posts")(request("POST", valid()))).status).toBe(403);
    await db.member.update({ where: { id: memberId }, data: { verifiedAt: new Date() } });
  });
  it("treats SQL-like search text as data and rejects HTML in post content", async () => {
    const created = await handler("posts")(request("POST", valid()));
    expect(created.status).toBe(201);
    const post = (await created.json()).data;
    createdPosts.push(post.id);
    const query = encodeURIComponent(`' OR 1=1 -- ${suffix}`);
    const results = await handler("posts")(request("GET", undefined, "", origin, `?q=${query}`));
    expect(results.status).toBe(200);
    expect((await results.json()).data).toHaveLength(0);
    expect((await handler("post")(request("PATCH", { scope: '<img src=x onerror=alert(1)>' }), post.id)).status).toBe(400);
    expect((await db.servicePost.findUniqueOrThrow({ where: { id: post.id } })).scope).toBe("Practice together");
  });
  it("limits edits and soft deletion to the owner and hides closed posts", async () => {
    const created = await handler("posts")(request("POST", valid()));
    expect(created.status).toBe(201);
    const item = (await created.json()).data; createdPosts.push(item.id);
    expect(item.member).not.toHaveProperty("email");
    expect((await handler("post")(request("PATCH", { title: "Bad" }, otherCookie), item.id)).status).toBe(404);
    expect((await handler("post")(request("PATCH", { mode: "ONSITE" }), item.id)).status).toBe(400);
    expect((await handler("post")(request("PATCH", { title: "Updated" }), item.id)).status).toBe(200);
    expect((await handler("post")(request("GET", undefined, ""), item.id)).status).toBe(200);
    expect((await handler("close")(request("POST", undefined, otherCookie), item.id)).status).toBe(404);
    expect((await handler("close")(request("POST"), item.id)).status).toBe(200);
    expect((await handler("post")(request("GET", undefined, ""), item.id)).status).toBe(404);
    expect((await handler("post")(request("DELETE"), item.id)).status).toBe(204);
    expect((await db.servicePost.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("DELETED");
  });
  it("filters discovery and makes bookmarks private and idempotent", async () => {
    const response = await handler("posts")(request("POST", valid()));
    const post = (await response.json()).data; createdPosts.push(post.id);
    const list = await handler("posts")(request("GET", undefined, "", origin, `?q=${suffix}&categoryId=${categoryId}`));
    expect((await list.json()).data.map((item: { id: string }) => item.id)).toContain(post.id);
    expect((await handler("posts")(request("GET", undefined, "", origin, "?limit=101"))).status).toBe(400);
    expect((await handler("bookmark")(request("PUT", undefined, otherCookie), post.id)).status).toBe(204);
    expect((await handler("bookmark")(request("PUT", undefined, otherCookie), post.id)).status).toBe(204);
    expect(await db.bookmark.count({ where: { memberId: otherId, postId: post.id } })).toBe(1);
    const bookmarked = await handler("bookmarks")(request("GET", undefined, otherCookie));
    expect((await bookmarked.json()).data.map((item: { id: string }) => item.id)).toContain(post.id);
    const ownBookmarks = await handler("bookmarks")(request("GET"));
    expect((await ownBookmarks.json()).data).toHaveLength(0);
    await db.member.update({ where: { id: memberId }, data: { status: "SUSPENDED" } });
    expect((await handler("post")(request("GET", undefined, ""), post.id)).status).toBe(404);
    const hiddenBookmarks = await handler("bookmarks")(request("GET", undefined, otherCookie));
    expect((await hiddenBookmarks.json()).data).toHaveLength(0);
    await db.member.update({ where: { id: memberId }, data: { status: "ACTIVE" } });
    await db.servicePost.update({ where: { id: post.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await handler("post")(request("GET", undefined, ""), post.id)).status).toBe(404);
    expect((await handler("bookmark")(request("DELETE", undefined, otherCookie), post.id)).status).toBe(204);
  });
  it("does not allow owners to change content hidden by moderation", async () => {
    const response = await handler("posts")(request("POST", valid()));
    const post = (await response.json()).data; createdPosts.push(post.id);
    await db.servicePost.update({ where: { id: post.id }, data: { status: "HIDDEN" } });
    expect((await handler("post")(request("GET", undefined, ""), post.id)).status).toBe(404);
    expect((await handler("post")(request("PATCH", { title: "Changed" }), post.id)).status).toBe(404);
    expect((await handler("post")(request("DELETE"), post.id)).status).toBe(404);
    const mine = await handler("own-posts")(request("GET"));
    expect((await mine.json()).data.map((item: { id: string }) => item.id)).toContain(post.id);
  });
  it("searches public members without private contact information and compares availability across time zones", async () => {
    await db.memberSkill.create({ data: { memberId, skillId, kind: "OFFERED", proficiency: "ADVANCED" } });
    await db.availability.create({ data: { memberId, weekday: 0, startMinute: 540, endMinute: 600 } });
    const filter = `?skillId=${skillId}&kind=OFFER&weekday=0&startMinute=840&endMinute=900&timezone=Asia%2FKarachi`;
    const members = createMemberDiscoveryHandler(db);
    const result = await members(request("GET", undefined, "", origin, filter));
    expect(result.status).toBe(200);
    const data = (await result.json()).data;
    expect(data.map((item: { id: string }) => item.id)).toContain(memberId);
    expect(data[0]).not.toHaveProperty("email");
    expect(data[0]).not.toHaveProperty("passwordHash");
    expect((await members(request("GET", undefined, "", origin, "?weekday=0"))).status).toBe(400);
    const detail = await members(request("GET", undefined, ""), memberId);
    expect((await detail.json()).data).not.toHaveProperty("email");
    await db.portfolioItem.createMany({ data: Array.from({ length: 21 }, (_, i) => ({ memberId, title: `Work ${i}`, description: "", link: "https://example.invalid" })) });
    const secondPage = await members(request("GET", undefined, "", origin, "?portfolioPage=2"), memberId);
    const paged = await secondPage.json();
    expect(paged.data.portfolio).toHaveLength(1);
    expect(paged.meta.portfolio).toMatchObject({ page: 2, limit: 20, total: 21 });
    await db.member.update({ where: { id: memberId }, data: { status: "SUSPENDED" } });
    expect((await members(request("GET", undefined, ""), memberId)).status).toBe(404);
    await db.member.update({ where: { id: memberId }, data: { status: "ACTIVE" } });
  });
  it("includes both occurrences of a repeated local hour at the end of daylight saving time", async () => {
    await db.member.update({ where: { id: memberId }, data: { timezone: "America/New_York" } });
    await db.availability.create({ data: { memberId, weekday: 6, startMinute: 90, endMinute: 105 } });
    const now = new Date("2026-11-01T00:00:00Z");
    const first = await availableMemberIds(db, { weekday: 6, startMinute: 330, endMinute: 345, timezone: "UTC" }, now);
    const second = await availableMemberIds(db, { weekday: 6, startMinute: 390, endMinute: 405, timezone: "UTC" }, now);
    expect(first).toContain(memberId);
    expect(second).toContain(memberId);
  });
});
