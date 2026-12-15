import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createReviewHandler } from "../../src/lib/server/reviews/handler";
import { editReview, ownReview, publicReviews, submitReview } from "../../src/lib/server/reviews/service";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const suffix = randomUUID(), secret = randomBytes(32).toString("hex"), appUrl = "https://app.example.invalid", now = new Date("2030-01-01T00:00:00Z"), day = 86_400_000;
let db: PrismaClient, ids: string[], categoryId: string, skillId: string;
const sessions: string[] = [], proposals: string[] = [], cookies: string[] = [];
async function fixture(completedAt: Date | null = now, status: "COMPLETED" | "CONFIRMED" = "COMPLETED") {
  const p = await db.proposal.create({ data: { memberAId: ids[0], memberBId: ids[1], status: "ACCEPTED", expiresAt: new Date(now.getTime() + day) } }); proposals.push(p.id);
  const session = await db.session.create({ data: { proposalId: p.id, memberAId: ids[0], memberBId: ids[1], proposedById: ids[0], startAt: new Date(now.getTime() - 2 * day), endAt: new Date(now.getTime() - day), mode: "REMOTE", status, completedAt } }); sessions.push(session.id); return session.id;
}
function http(method: string, cookie = "", body?: unknown, origin = appUrl) {
  return new Request(`${appUrl}/api/v1/reviews`, { method, headers: { cookie, origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
describe("reviews and publication", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 8 }) });
    const members = await Promise.all(["a", "b", "outside"].map((name) => db.member.create({ data: { email: `review-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date() } })));
    ids = members.map((member) => member.id);
    for (const member of members) { const auth = await createSession(db, member.id, member.passwordHash); if (!auth) throw new Error("Fixture authentication failed"); cookies.push(`ss_access=${await createAccessToken(member.id, auth.familyId, secret)}`); }
    categoryId = (await db.skillCategory.create({ data: { name: `review-${suffix}` } })).id;
    skillId = (await db.skill.create({ data: { categoryId, name: "Practice", status: "APPROVED" } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.notification.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.review.deleteMany({ where: { sessionId: { in: sessions } } });
    await db.session.deleteMany({ where: { id: { in: sessions } } });
    await db.proposal.deleteMany({ where: { id: { in: proposals } } });
    await db.skill.deleteMany({ where: { id: skillId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  it("keeps the first review private, publishes both together and excludes hidden reviews from the average", async () => {
    const id = await fixture();
    const first = await submitReview(db, ids[0], id, { rating: 5, comment: "Useful" }, now);
    expect((await ownReview(db, ids[0], id)).review?.id).toBe(first.id);
    expect((await ownReview(db, ids[1], id)).review).toBeNull();
    expect((await publicReviews(db, ids[1], 1, 20, now)).meta.total).toBe(0);
    await submitReview(db, ids[1], id, { rating: 3 }, now);
    expect((await publicReviews(db, ids[1], 1, 20, now)).meta).toMatchObject({ total: 1, averageRating: 5 });
    await db.review.update({ where: { id: first.id }, data: { hiddenAt: now } });
    expect((await publicReviews(db, ids[1], 1, 20, now)).meta).toMatchObject({ total: 0, averageRating: null });
    expect((await publicReviews(db, ids[0], 1, 20, now)).meta.total).toBe(1);
    expect(await db.notification.count({ where: { eventKey: { startsWith: `review/${first.id}/` } } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { eventKey: { startsWith: `review/${first.id}/` } } })).toBe(1);
  });
  it("enforces the exact submission and editing deadlines and publishes at the deadline", async () => {
    const id = await fixture();
    const review = await submitReview(db, ids[0], id, { rating: 4 }, now);
    await editReview(db, ids[0], review.id, { rating: 2 }, new Date(now.getTime() + day - 1));
    await expect(editReview(db, ids[0], review.id, { rating: 1 }, new Date(now.getTime() + day))).rejects.toMatchObject({ kind: "CONFLICT" });
    expect((await publicReviews(db, ids[1], 1, 20, new Date(now.getTime() + 14 * day - 1))).data.some((r) => r.id === review.id)).toBe(false);
    expect((await publicReviews(db, ids[1], 1, 20, new Date(now.getTime() + 14 * day))).data.some((r) => r.id === review.id)).toBe(true);
    await expect(submitReview(db, ids[1], id, { rating: 3 }, new Date(now.getTime() + 14 * day))).rejects.toMatchObject({ kind: "CONFLICT" });
  });
  it("rejects incomplete sessions, outsiders and concurrent duplicate submissions", async () => {
    const pending = await fixture(null, "CONFIRMED"), id = await fixture();
    await expect(submitReview(db, ids[0], pending, { rating: 3 }, now)).rejects.toMatchObject({ kind: "CONFLICT" });
    await expect(submitReview(db, ids[2], id, { rating: 3 }, now)).rejects.toMatchObject({ kind: "NOT_FOUND" });
    const outcomes = await Promise.allSettled([submitReview(db, ids[0], id, { rating: 4 }, now), submitReview(db, ids[0], id, { rating: 5 }, now)]);
    expect(outcomes.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const review = await db.review.findFirstOrThrow({ where: { sessionId: id } });
    await expect(editReview(db, ids[1], review.id, { rating: 1 }, now)).rejects.toMatchObject({ kind: "NOT_FOUND" });
  });
  it("checks authentication, origin, ownership and validation on routes", async () => {
    const id = await fixture(new Date(Date.now() - 60_000)), deps = { db, secret, appUrl }, session = createReviewHandler("session", deps), edit = createReviewHandler("edit", deps), pub = createReviewHandler("public", deps);
    expect((await session(http("GET"), id)).status).toBe(401);
    expect((await session(http("GET", cookies[2]), id)).status).toBe(404);
    expect((await session(http("POST", cookies[0], { rating: 3 }, "https://other.example.invalid"), id)).status).toBe(403);
    for (const body of [{ rating: 0 }, { rating: 2.5 }, { rating: 3, comment: "<script>" }, { rating: 3, revieweeId: ids[2] }]) expect((await session(http("POST", cookies[0], body), id)).status).toBe(400);
    const response = await session(http("POST", cookies[0], { rating: 3 }), id); expect(response.status).toBe(201);
    const review = (await response.json()).data;
    expect((await edit(http("PATCH", cookies[1], { rating: 2 }), review.id)).status).toBe(404);
    expect((await edit(http("PATCH", "", { rating: 2 }), review.id)).status).toBe(401);
    expect((await pub(http("GET"), ids[1])).status).toBe(200);
    await db.member.update({ where: { id: ids[0] }, data: { status: "SUSPENDED" } });
    expect((await edit(http("PATCH", cookies[0], { rating: 2 }), review.id)).status).toBe(401);
    await db.member.update({ where: { id: ids[0] }, data: { status: "ACTIVE" } });
  });
});
