import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createReportHandler } from "../../src/lib/server/reports/handler";
import { createAdminReportHandler } from "../../src/lib/server/reports/admin-handler";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const suffix = randomUUID(), secret = randomBytes(32).toString("hex"), appUrl = "https://app.example.invalid";
let db: PrismaClient, ids: string[] = [], proposalId = "", sessionId = "", reviewId = "";
const cookies: string[] = [];
function request(method: string, cookie = "", body?: unknown, origin = appUrl, query = "") {
  return new Request(`${appUrl}/api/v1/reports${query}`, { method, headers: { cookie, origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
describe("report routes", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 8 }) });
    const members = await Promise.all(["a", "b", "unverified", "admin"].map((name) => db.member.create({ data: { email: `reports-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC", role: name === "admin" ? "ADMIN" : "MEMBER", verifiedAt: name === "unverified" ? null : new Date() } })));
    ids = members.map((m) => m.id);
    for (const member of members) { const auth = await createSession(db, member.id, member.passwordHash); if (!auth) throw new Error("Fixture authentication failed"); cookies.push(`ss_access=${await createAccessToken(member.id, auth.familyId, secret)}`); }
    const proposal = await db.proposal.create({ data: { memberAId: ids[0], memberBId: ids[1], status: "ACCEPTED", expiresAt: new Date(Date.now() + 60_000) } }); proposalId = proposal.id;
    const session = await db.session.create({ data: { proposalId, memberAId: ids[0], memberBId: ids[1], proposedById: ids[0], mode: "REMOTE", status: "COMPLETED", startAt: new Date(Date.now() - 120_000), endAt: new Date(Date.now() - 60_000), completedAt: new Date() } }); sessionId = session.id;
    reviewId = (await db.review.create({ data: { sessionId, reviewerId: ids[0], revieweeId: ids[1], rating: 4 } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.report.deleteMany({ where: { reporterId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.notification.deleteMany({ where: { memberId: { in: ids } } });
    await db.review.deleteMany({ where: { sessionId } }); await db.session.deleteMany({ where: { id: sessionId } }); await db.proposal.deleteMany({ where: { id: proposalId } });
    await db.member.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  });
  it("requires verified authentication, same-origin mutations, and valid input", async () => {
    const create = createReportHandler("create", { db, secret, appUrl });
    const body = { targetType: "MEMBER", targetId: ids[1], reason: "SPAM", details: "Example" };
    expect((await create(request("POST", "", body))).status).toBe(401);
    expect((await create(request("POST", cookies[2], body))).status).toBe(403);
    expect((await create(request("POST", cookies[0], body, "https://evil.example"))).status).toBe(403);
    expect((await create(request("POST", cookies[0], { ...body, reporterId: ids[1] }))).status).toBe(400);
    expect((await create(request("POST", cookies[0], { ...body, targetId: randomUUID() }))).status).toBe(404);
    expect((await create(request("POST", cookies[0], body))).status).toBe(201);
  });
  it("does not reveal or accept an unpublished or hidden review", async () => {
    const create = createReportHandler("create", { db, secret, appUrl });
    const body = { targetType: "REVIEW", targetId: reviewId, reason: "OTHER", details: "Example" };
    expect((await create(request("POST", cookies[1], body))).status).toBe(404);
    await db.review.create({ data: { sessionId, reviewerId: ids[1], revieweeId: ids[0], rating: 4 } });
    expect((await create(request("POST", cookies[1], body))).status).toBe(201);
    await db.review.update({ where: { id: reviewId }, data: { hiddenAt: new Date() } });
    expect((await create(request("POST", cookies[1], body))).status).toBe(404);
  });
  it("accepts a content appeal only from the affected author", async () => {
    const create = createReportHandler("create", { db, secret, appUrl });
    const action = await db.auditLog.create({ data: { actorId: ids[3], targetType: "REVIEW", targetId: reviewId, action: "REVIEW_HIDDEN", reason: "Reviewed", metadata: {} } });
    const body = { targetType: "APPEAL", targetId: action.id, reason: "OTHER", details: "Please review" };
    expect((await create(request("POST", cookies[1], body))).status).toBe(404);
    expect((await create(request("POST", cookies[0], body))).status).toBe(201);
  });
  it("lists only the caller's reports and rejects invalid pagination", async () => {
    const mine = createReportHandler("mine", { db, secret, appUrl });
    const first = await (await mine(request("GET", cookies[0]))).json(), second = await (await mine(request("GET", cookies[1]))).json();
    expect(first.meta.total).toBe(2); expect(second.meta.total).toBe(1);
    expect(first.data.some((entry: { targetMemberId: string | null }) => entry.targetMemberId === ids[1])).toBe(true); expect(second.data[0].targetReviewId).toBe(reviewId);
    expect((await mine(request("GET", cookies[0], undefined, appUrl, "?page=1&page=2"))).status).toBe(400);
    await db.member.update({ where: { id: ids[0] }, data: { status: "SUSPENDED" } });
    expect((await mine(request("GET", cookies[0]))).status).toBe(401);
  });
  it("restricts the queue and records exactly one audited resolution under concurrent actions", async () => {
    const deps = { db, secret, appUrl }, queue = createAdminReportHandler("queue", deps), action = createAdminReportHandler("action", deps);
    const report = await db.report.findFirstOrThrow({ where: { reporterId: ids[1] } });
    expect((await queue(request("GET"))).status).toBe(401);
    expect((await queue(request("GET", cookies[1]))).status).toBe(403);
    expect((await queue(request("GET", cookies[3]))).status).toBe(200);
    const input = { action: "RESOLVE", reason: "Reviewed" };
    expect((await action(request("POST", cookies[1], input), report.id)).status).toBe(403);
    expect((await action(request("POST", cookies[3], input, "https://evil.example"), report.id)).status).toBe(403);
    const responses = await Promise.all([action(request("POST", cookies[3], input), report.id), action(request("POST", cookies[3], input), report.id)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await db.auditLog.count({ where: { actorId: ids[3], targetId: report.id, action: "REPORT_RESOLVED" } })).toBe(1);
    expect((await db.report.findUniqueOrThrow({ where: { id: report.id } })).resolution).toBe("Reviewed");
  });
  it("resolves a report with a moderation action atomically and leaves it open on conflict", async () => {
    const action = createAdminReportHandler("action", { db, secret, appUrl });
    const report = await db.report.create({ data: { reporterId: ids[1], targetMemberId: ids[2], reason: "OTHER", details: "Reported member" } });
    const body = { action: "RESOLVE", reason: "Reviewed", moderation: { action: "SUSPEND" } };
    expect((await action(request("POST", cookies[3], body), report.id)).status).toBe(200);
    expect((await db.member.findUniqueOrThrow({ where: { id: ids[2] } })).status).toBe("SUSPENDED");
    expect((await db.report.findUniqueOrThrow({ where: { id: report.id } })).status).toBe("RESOLVED");
    expect(await db.auditLog.count({ where: { actorId: ids[3], OR: [{ targetId: ids[2], action: "MEMBER_SUSPENDED" }, { targetId: report.id, action: "REPORT_RESOLVED" }] } })).toBe(2);
    const second = await db.report.create({ data: { reporterId: ids[1], targetMemberId: ids[2], reason: "OTHER", details: "Second report" } });
    expect((await action(request("POST", cookies[3], body), second.id)).status).toBe(409);
    expect((await db.report.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("OPEN");
    expect(await db.auditLog.count({ where: { targetId: second.id } })).toBe(0);
  });
  it("can restore reported content while resolving its report", async () => {
    const action = createAdminReportHandler("action", { db, secret, appUrl });
    const report = await db.report.create({ data: { reporterId: ids[1], targetReviewId: reviewId, reason: "OTHER", details: "Review decision" } });
    expect((await action(request("POST", cookies[3], { action: "RESOLVE", reason: "Restored", moderation: { action: "UNHIDE" } }), report.id)).status).toBe(200);
    expect((await db.review.findUniqueOrThrow({ where: { id: reviewId } })).hiddenAt).toBeNull();
    expect((await db.report.findUniqueOrThrow({ where: { id: report.id } })).status).toBe("RESOLVED");
    expect(await db.notification.count({ where: { memberId: ids[0], type: "moderation.unhidden" } })).toBe(1);
  });
});
