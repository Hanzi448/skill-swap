import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { authenticateRequest } from "../../src/lib/server/auth/authorization";
import { hashPassword } from "../../src/lib/server/auth/credentials";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createMemberModerationHandler } from "../../src/lib/server/moderation/member-handler";
import { createSuspensionAppealHandler } from "../../src/lib/server/moderation/appeal-handler";
import { createContentModerationHandler } from "../../src/lib/server/moderation/content-handler";
import { createExchangeModerationHandler } from "../../src/lib/server/moderation/exchange-handler";
import { createCatalogModerationHandler } from "../../src/lib/server/moderation/catalog-handler";
import { createModerationReadHandler } from "../../src/lib/server/moderation/read-handler";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const suffix = randomUUID(), secret = randomBytes(32).toString("hex"), appUrl = "https://app.example.invalid", password = "testing-password";
let db: PrismaClient, ids: string[] = [], suspensionId = "", otherActionId = "", categoryId = "", skillId = "", postId = "", proposalId = "", sessionId = "", extraCategoryId = "", extraSkillId = "";
const cookies: string[] = [];
const request = (method: string, cookie = "", value?: unknown, origin = appUrl) => new Request(`${appUrl}/api/v1/appeals`, { method, headers: { cookie, origin }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
describe("suspension and restricted appeals", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 8 }) });
    const passwordHash = await hashPassword(password);
    const members = await Promise.all(["admin", "member", "other"].map((name) => db.member.create({ data: { email: `moderation-${name}-${suffix}@example.invalid`, name, passwordHash, timezone: "UTC", role: name === "admin" ? "ADMIN" : "MEMBER", verifiedAt: name === "other" ? null : new Date() } })));
    ids = members.map((m) => m.id);
    for (const member of members) { const auth = await createSession(db, member.id, passwordHash); if (!auth) throw new Error("Fixture authentication failed"); cookies.push(`ss_access=${await createAccessToken(member.id, auth.familyId, secret)}`); }
  }, 30_000);
  afterAll(async () => {
    if (!db) return;
    await db.report.deleteMany({ where: { reporterId: { in: ids } } });
    await db.notification.deleteMany({ where: { memberId: { in: ids } } }); await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.session.deleteMany({ where: { id: sessionId } }); await db.proposal.deleteMany({ where: { id: proposalId } });
    await db.servicePost.deleteMany({ where: { id: postId } }); await db.skill.deleteMany({ where: { id: skillId } }); await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.skill.deleteMany({ where: { id: extraSkillId } }); await db.skillCategory.deleteMany({ where: { id: extraCategoryId } });
    await db.member.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  });
  it("suspends atomically, revokes existing sessions and records the end without auto-reactivating", async () => {
    const handler = createMemberModerationHandler({ db, secret, appUrl });
    const input = { action: "SUSPEND", reason: "Policy violation", until: new Date(Date.now() + 60_000).toISOString() };
    expect((await handler(request("POST", cookies[1], input), ids[2])).status).toBe(403);
    expect((await handler(request("POST", cookies[0], input, "https://evil.example"), ids[1])).status).toBe(403);
    const response = await handler(request("POST", cookies[0], input), ids[1]); expect(response.status).toBe(200);
    suspensionId = (await response.json()).data.auditId;
    expect(await authenticateRequest(db, request("GET", cookies[1]), secret)).toBeNull();
    expect((await db.member.findUniqueOrThrow({ where: { id: ids[1] } })).status).toBe("SUSPENDED");
    expect(await db.authSession.count({ where: { memberId: ids[1], revokedAt: null } })).toBe(0);
    const other = await handler(request("POST", cookies[0], { action: "SUSPEND", reason: "Other case" }), ids[2]);
    expect(other.status).toBe(200); otherActionId = (await other.json()).data.auditId;
    const login = createSuspensionAppealHandler("login", { db, secret, appUrl, secureCookies: false, clientIp: () => "127.0.0.1" });
    expect((await login(request("POST", "", { email: `moderation-other-${suffix}@example.invalid`, password }))).status).toBe(200);
  });
  it("allows only the suspended member's own appeal with a separate scoped token", async () => {
    const deps = { db, secret, appUrl, secureCookies: false, clientIp: () => "127.0.0.1" }, login = createSuspensionAppealHandler("login", deps), appeals = createSuspensionAppealHandler("appeals", deps);
    const email = `moderation-member-${suffix}@example.invalid`;
    expect((await login(request("POST", "", { email, password: "wrong-password" }))).status).toBe(401);
    const response = await login(request("POST", "", { email, password })); expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie"); if (!setCookie) throw new Error("Appeal cookie missing");
    const appealCookie = setCookie.split(";")[0];
    expect(await authenticateRequest(db, request("GET", `ss_access=${appealCookie.slice("ss_appeal=".length)}`), secret)).toBeNull();
    expect((await appeals(request("GET", `ss_appeal=${cookies[1].slice("ss_access=".length)}`))).status).toBe(401);
    expect((await appeals(request("GET", cookies[1]))).status).toBe(401);
    const list = await (await appeals(request("GET", appealCookie))).json();
    expect(list.data.actions.map((a: { id: string }) => a.id)).toEqual([suspensionId]);
    expect((await appeals(request("POST", appealCookie, { actionId: otherActionId, details: "Please review" }))).status).toBe(404);
    expect((await appeals(request("POST", appealCookie, { actionId: suspensionId, details: "Please review" }, "https://evil.example"))).status).toBe(403);
    expect((await appeals(request("POST", appealCookie, { actionId: suspensionId, details: "Please review" }))).status).toBe(201);
    const moderator = createMemberModerationHandler({ db, secret, appUrl });
    expect((await moderator(request("POST", cookies[0], { action: "REACTIVATE", reason: "Reviewed" }), ids[1])).status).toBe(200);
    expect((await appeals(request("GET", appealCookie))).status).toBe(401);
    expect((await db.member.findUniqueOrThrow({ where: { id: ids[1] } })).suspendedUntil).toBeNull();
    expect((await moderator(request("POST", cookies[0], { action: "REACTIVATE", reason: "Again" }), ids[1])).status).toBe(409);
    const member = await db.member.findUniqueOrThrow({ where: { id: ids[1] }, select: { passwordHash: true } });
    const fresh = await createSession(db, ids[1], member.passwordHash); if (!fresh) throw new Error("Fixture sign-in failed");
    cookies[4] = `ss_access=${await createAccessToken(ids[1], fresh.familyId, secret)}`;
  }, 30_000);
  it("audits hiding and restores a closed post to its original status", async () => {
    categoryId = (await db.skillCategory.create({ data: { name: `moderation-${suffix}` } })).id;
    skillId = (await db.skill.create({ data: { categoryId, name: "fixture", status: "APPROVED" } })).id;
    postId = (await db.servicePost.create({ data: { memberId: ids[1], skillId, status: "CLOSED", kind: "OFFER", title: "Example", scope: "Example", durationMinutes: 60, mode: "REMOTE" } })).id;
    const handler = createContentModerationHandler({ db, secret, appUrl });
    const input = { targetType: "POST", targetId: postId, action: "HIDE", reason: "Reviewed" };
    expect((await handler(request("POST", cookies[4], input))).status).toBe(403);
    expect((await handler(request("POST", cookies[0], input))).status).toBe(200);
    expect((await db.servicePost.findUniqueOrThrow({ where: { id: postId } })).status).toBe("HIDDEN");
    expect((await handler(request("POST", cookies[0], { ...input, action: "UNHIDE" }))).status).toBe(200);
    expect((await db.servicePost.findUniqueOrThrow({ where: { id: postId } })).status).toBe("CLOSED");
    expect(await db.auditLog.count({ where: { targetType: "POST", targetId: postId } })).toBe(2);
  });
  it("lets an administrator explicitly cancel a suspended member's exchange and queues notices atomically", async () => {
    const proposal = await db.proposal.create({ data: { memberAId: ids[1], memberBId: ids[2], status: "ACCEPTED", expiresAt: new Date(Date.now() + 60_000) } }); proposalId = proposal.id;
    sessionId = (await db.session.create({ data: { proposalId, memberAId: ids[1], memberBId: ids[2], proposedById: ids[1], startAt: new Date(Date.now() + 60_000), endAt: new Date(Date.now() + 120_000), mode: "REMOTE", status: "CONFIRMED" } })).id;
    const handler = createExchangeModerationHandler({ db, secret, appUrl }), input = { action: "CANCEL", reason: "Moderation decision" };
    expect((await handler(request("POST", cookies[4], input), proposalId)).status).toBe(403);
    expect((await handler(request("POST", cookies[0], input), proposalId)).status).toBe(200);
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("CANCELLED");
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe("CANCELLED");
    expect(await db.notification.count({ where: { eventKey: { startsWith: `proposal/${proposalId}/admin-cancelled/` } } })).toBe(2);
    expect(await db.emailOutbox.count({ where: { eventKey: { startsWith: `proposal/${proposalId}/admin-cancelled/` } } })).toBe(2);
    expect((await handler(request("POST", cookies[0], input), proposalId)).status).toBe(409);
  });
  it("requires administrators and audits category and pending skill changes", async () => {
    const deps = { db, secret, appUrl }, category = createCatalogModerationHandler("category-create", deps), edit = createCatalogModerationHandler("category-edit", deps), action = createCatalogModerationHandler("skill-action", deps);
    expect((await category(request("POST", cookies[4], { name: "Not allowed" }))).status).toBe(403);
    const response = await category(request("POST", cookies[0], { name: `catalog-${suffix}` })); expect(response.status).toBe(201);
    extraCategoryId = (await response.json()).data.id;
    expect((await category(request("POST", cookies[0], { name: `CATALOG-${suffix}` }))).status).toBe(409);
    expect((await edit(request("PATCH", cookies[0], { active: false }), extraCategoryId)).status).toBe(200);
    extraSkillId = (await db.skill.create({ data: { categoryId: extraCategoryId, name: "requested", status: "PENDING", requestedById: ids[1] } })).id;
    expect((await action(request("POST", cookies[0], { action: "APPROVE", reason: "Suitable" }), extraSkillId)).status).toBe(200);
    expect((await action(request("POST", cookies[0], { action: "REJECT", reason: "Stale" }), extraSkillId)).status).toBe(409);
    expect(await db.auditLog.count({ where: { actorId: ids[0], targetId: { in: [extraCategoryId, extraSkillId] } } })).toBe(3);
    const overview = createModerationReadHandler("overview", { db, secret });
    expect((await overview(request("GET", cookies[4]))).status).toBe(403);
    for (const route of ["overview", "members", "audit", "exchanges", "categories", "skills"] as const) {
      const read = createModerationReadHandler(route, { db, secret });
      expect((await read(request("GET"))).status).toBe(401);
      expect((await read(request("GET", cookies[4]))).status).toBe(403);
    }
    const result = await overview(request("GET", cookies[0])); expect(result.status).toBe(200);
    expect(typeof (await result.json()).data.openReports).toBe("number");
  });
  it("prevents concurrent suspension of the last active administrator", async ({ skip }) => {
    if (await db.member.count({ where: { role: "ADMIN", status: "ACTIVE" } }) !== 1) skip();
    const existing = await db.member.findUniqueOrThrow({ where: { id: ids[0] }, select: { passwordHash: true } });
    const second = await db.member.create({ data: { email: `moderation-admin2-${suffix}@example.invalid`, name: "Second admin", passwordHash: existing.passwordHash, timezone: "UTC", role: "ADMIN", verifiedAt: new Date() } }); ids.push(second.id);
    const auth = await createSession(db, second.id, existing.passwordHash); if (!auth) throw new Error("Fixture sign-in failed");
    const secondCookie = `ss_access=${await createAccessToken(second.id, auth.familyId, secret)}`;
    const handler = createMemberModerationHandler({ db, secret, appUrl }), input = { action: "SUSPEND", reason: "Concurrent test" };
    const responses = await Promise.all([handler(request("POST", cookies[0], input), second.id), handler(request("POST", secondCookie, input), ids[0])]);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    // The losing request may authenticate after its session has been revoked.
    expect(responses.filter((response) => [401, 403, 409].includes(response.status))).toHaveLength(1);
    expect(await db.member.count({ where: { id: { in: [ids[0], second.id] }, role: "ADMIN", status: "ACTIVE" } })).toBe(1);
  });
});
