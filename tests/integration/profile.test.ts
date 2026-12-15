import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createProfileHandler } from "../../src/lib/server/profile/handler";
import { approvedCatalogInput, seedApprovedCatalog } from "../../prisma/seed-catalog";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const secret = randomBytes(32).toString("hex"), origin = "https://app.example.invalid", suffix = randomUUID();
const emails = [`profile-${suffix}@example.invalid`, `other-${suffix}@example.invalid`];
let db: PrismaClient, memberId: string, otherId: string, categoryId: string, approvedId: string, pendingId: string;
let cookie: string, otherCookie: string;
function request(method: string, data?: unknown, session = cookie, requestOrigin = origin) {
  return new Request(`${origin}/api/v1/test`, { method, headers: { origin: requestOrigin, cookie: session ?? "", "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
}
function handler(action: Parameters<typeof createProfileHandler>[0]) { return createProfileHandler(action, { db, secret, appUrl: origin }); }

describe("profile, skills and availability", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
    const [member, other] = await Promise.all(emails.map((email) => db.member.create({ data: { email, name: "Test member", passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date() } })));
    memberId = member.id; otherId = other.id;
    const sessions = await Promise.all([createSession(db, memberId, member.passwordHash), createSession(db, otherId, other.passwordHash)]);
    if (!sessions[0] || !sessions[1]) throw new Error("Could not create test sessions.");
    cookie = `ss_access=${await createAccessToken(memberId, sessions[0].familyId, secret)}`;
    otherCookie = `ss_access=${await createAccessToken(otherId, sessions[1].familyId, secret)}`;
    categoryId = (await db.skillCategory.create({ data: { name: `profile-test-${suffix}` } })).id;
    approvedId = (await db.skill.create({ data: { categoryId, name: `approved-${suffix}`, status: "APPROVED" } })).id;
    pendingId = (await db.skill.create({ data: { categoryId, name: `pending-${suffix}`, status: "PENDING" } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.memberSkill.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.portfolioItem.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.availability.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.skill.deleteMany({ where: { categoryId } });
    await db.skillCategory.deleteMany({ where: { id: categoryId } });
    await db.authSession.deleteMany({ where: { memberId: { in: [memberId, otherId] } } });
    await db.member.deleteMany({ where: { id: { in: [memberId, otherId] } } });
    await db.$disconnect();
  });

  it("requires a current account and a same-origin mutation, validates fields and omits secrets", async () => {
    const patch = handler("profile");
    expect((await patch(request("PATCH", { name: "Name" }, ""))).status).toBe(401);
    expect((await patch(request("PATCH", { name: "Name" }, cookie, "https://attacker.invalid"))).status).toBe(403);
    for (const invalid of [{ timezone: "Invalid/Zone" }, { timezone: "+05:00" }, { name: "<script>" }, { role: "ADMIN" }, { bio: "x".repeat(2001) }]) {
      expect((await patch(request("PATCH", invalid))).status).toBe(400);
    }
    const response = await patch(request("PATCH", { name: " Updated ", bio: "Hello", timezone: "Asia/Karachi", remoteOk: true }));
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data).toMatchObject({ name: "Updated", bio: "Hello", timezone: "Asia/Karachi", remoteOk: true });
    expect(data).not.toHaveProperty("passwordHash");
  });

  it("publishes only approved skills and scopes member skills to the actor", async () => {
    const catalog = await handler("catalog-skills")(new Request(`${origin}/api/v1/skills?limit=100`));
    const data = (await catalog.json()).data as { id: string }[];
    expect(data.some((item) => item.id === approvedId)).toBe(true);
    expect(data.some((item) => item.id === pendingId)).toBe(false);
    expect((await handler("skills")(request("POST", { skillId: pendingId, kind: "OFFERED", proficiency: "BEGINNER" }))).status).toBe(404);
    const created = await handler("skills")(request("POST", { skillId: approvedId, kind: "OFFERED", proficiency: "BEGINNER" }));
    const id = (await created.json()).data.id;
    expect(created.status).toBe(200);
    const list = await handler("skills")(request("GET"));
    expect((await list.json()).meta).toEqual({ page: 1, limit: 20, total: 1 });
    expect((await handler("skills")(new Request(`${origin}/api/v1/me/skills?limit=101`, { headers: { cookie } }))).status).toBe(400);
    expect((await handler("skill")(request("DELETE", undefined, otherCookie), id)).status).toBe(404);
    expect((await handler("skills")(request("POST", { skillId: approvedId, kind: "OFFERED", proficiency: "ADVANCED" }))).status).toBe(200);
    expect(await db.memberSkill.count({ where: { memberId, skillId: approvedId } })).toBe(1);
    expect((await handler("skill")(request("DELETE"), id)).status).toBe(204);
  });

  it("validates links and prevents another member from editing or deleting portfolio items", async () => {
    for (const link of ["javascript:alert(1)", "https://user:pass@example.invalid/"]) expect((await handler("portfolio")(request("POST", { title: "Test", description: "", link }))).status).toBe(400);
    const created = await handler("portfolio")(request("POST", { title: "Project", description: "Work", link: "https://example.invalid/project" }));
    expect(created.status).toBe(201);
    expect((await (await handler("portfolio")(request("GET"))).json()).meta).toEqual({ page: 1, limit: 20, total: 1 });
    const id = (await created.json()).data.id;
    expect((await handler("portfolio-item")(request("PATCH", { title: "Other" }, otherCookie), id)).status).toBe(404);
    expect((await handler("portfolio-item")(request("DELETE", undefined, otherCookie), id)).status).toBe(404);
    expect((await handler("portfolio-item")(request("PATCH", { title: "Updated" }), id)).status).toBe(200);
    expect((await handler("portfolio-item")(request("DELETE"), id)).status).toBe(204);
  });

  it("normalizes weekly availability atomically and leaves prior slots on invalid input", async () => {
    const availability = handler("availability");
    const slots = [{ weekday: 0, startMinute: 600, endMinute: 660 }, { weekday: 0, startMinute: 630, endMinute: 720 }, { weekday: 1, startMinute: 60, endMinute: 120 }];
    const response = await availability(request("PUT", { slots }));
    expect((await response.json()).data).toEqual([{ weekday: 0, startMinute: 600, endMinute: 720 }, { weekday: 1, startMinute: 60, endMinute: 120 }]);
    expect((await availability(request("PUT", { slots: [{ weekday: 0, startMinute: 100, endMinute: 50 }] }))).status).toBe(400);
    expect(await db.availability.count({ where: { memberId } })).toBe(2);
    expect((await availability(request("GET", undefined, otherCookie)).then((value) => value.json())).data).toEqual([]);
  });

  it("allows only verified members to submit pending catalog requests", async () => {
    await db.member.update({ where: { id: memberId }, data: { verifiedAt: null } });
    expect((await handler("request-skill")(request("POST", { categoryId, name: `requested-${suffix}` }))).status).toBe(403);
    await db.member.update({ where: { id: memberId }, data: { verifiedAt: new Date() } });
    const created = await handler("request-skill")(request("POST", { categoryId, name: `requested-${suffix}` }));
    expect(created.status).toBe(201);
    expect((await created.json()).data.status).toBe("PENDING");
    expect((await handler("request-skill")(request("POST", { categoryId, name: `REQUESTED-${suffix}` }))).status).toBe(409);
  });

  it("adds only supplied approved catalog entries without changing existing pending skills", async () => {
    const name = `profile-test-${suffix}`;
    const entries = [{ name, skills: [`pending-${suffix}`, `new-${suffix}`] }];
    expect(approvedCatalogInput.safeParse([{ name, skills: ["Skill", "skill"] }]).success).toBe(false);
    await db.$transaction((tx) => seedApprovedCatalog(tx, entries));
    await db.$transaction((tx) => seedApprovedCatalog(tx, entries));
    expect((await db.skill.findUniqueOrThrow({ where: { id: pendingId } })).status).toBe("PENDING");
    expect(await db.skill.count({ where: { categoryId, name: `new-${suffix}`, status: "APPROVED" } })).toBe(1);
  });

  it("runs the catalog importer only against local nonproduction databases", async () => {
    const directory = mkdtempSync(join(tmpdir(), "skillswap-catalog-test-"));
    const file = join(directory, "approved.json");
    try {
      writeFileSync(file, JSON.stringify([{ name: `profile-test-${suffix}`, skills: [`cli-${suffix}`] }]));
      const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", DATABASE_URL: isolatedTestDatabaseUrl(process.env.DATABASE_URL) };
      const run = (overrides: Partial<NodeJS.ProcessEnv> = {}) => spawnSync(process.execPath, ["scripts/seed-catalog.mjs", file], { env: { ...env, ...overrides }, encoding: "utf8", timeout: 30_000 });
      expect(run().status).toBe(0);
      expect(run().status).toBe(0);
      expect(await db.skill.count({ where: { categoryId, name: `cli-${suffix}`, status: "APPROVED" } })).toBe(1);
      expect(run({ NODE_ENV: "production" }).status).toBe(1);
      expect(run({ DATABASE_URL: "postgresql://user:password@example.invalid/db?sslmode=require" }).status).toBe(1);
    } finally { unlinkSync(file); rmdirSync(directory); }
  }, 120_000);
});
