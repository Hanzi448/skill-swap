import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { seedDemo } from "../../prisma/seed-demo";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const approved: unknown = JSON.parse(readFileSync("prisma/approved-catalog.json", "utf8"));
const synthetic: unknown = JSON.parse(readFileSync("prisma/demo-catalog.json", "utf8"));
let db: PrismaClient;

describe("local synthetic demo seed", () => {
  beforeAll(() => { db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 1 }) }); });
  afterAll(async () => { await db?.$disconnect(); });

  it("creates the complete catalog and fixtures once without overwriting existing data", async () => {
    const rollback = new Error("ROLL_BACK_DEMO_FIXTURES");
    await expect(db.$transaction(async (tx) => {
      await seedDemo(tx, approved, synthetic, "synthetic-test-hash", new Date("2026-12-16T00:00:00Z"));
      const members = await tx.member.findMany({ where: { email: { endsWith: "@demo.invalid" } }, select: { id: true, email: true, role: true } });
      expect(members).toHaveLength(31);
      expect(members.filter((m) => m.role === "ADMIN")).toHaveLength(1);
      expect(members.filter((m) => m.role === "MEMBER")).toHaveLength(30);
      const ids = members.map((member) => member.id);
      expect(await tx.skill.count({ where: { name: { startsWith: "demo: " } } })).toBe(40);
      expect(await tx.servicePost.count({ where: { memberId: { in: ids } } })).toBe(100);
      expect(await tx.memberSkill.count({ where: { memberId: { in: ids } } })).toBe(62);
      expect(await tx.proposal.count({ where: { memberAId: { in: ids } } })).toBe(6);
      expect(await tx.session.count({ where: { memberAId: { in: ids } } })).toBe(6);
      expect(await tx.review.count({ where: { reviewerId: { in: ids } } })).toBe(6);
      expect(await tx.report.count({ where: { reporterId: { in: ids } } })).toBe(1);
      await tx.member.update({ where: { id: members[0].id }, data: { name: "Preserved edit" } });
      await seedDemo(tx, approved, synthetic, "different-hash");
      expect((await tx.member.findUniqueOrThrow({ where: { id: members[0].id } })).name).toBe("Preserved edit");
      expect(await tx.servicePost.count({ where: { memberId: { in: ids } } })).toBe(100);
      expect(await tx.proposal.count({ where: { memberAId: { in: ids } } })).toBe(6);
      throw rollback;
    }, { timeout: 60000 })).rejects.toBe(rollback);
  }, 90_000);

  it("refuses a pending catalog collision instead of approving it", async () => {
    await expect(db.$transaction(async (tx) => {
      const category = await tx.skillCategory.upsert({ where: { name: "Technology" }, create: { name: "Technology" }, update: {} });
      const skill = await tx.skill.upsert({ where: { categoryId_name: { categoryId: category.id, name: "demo: frontend development" } }, create: { categoryId: category.id, name: "demo: frontend development", status: "PENDING" }, update: { status: "PENDING" } });
      await expect(seedDemo(tx, approved, synthetic, "synthetic-test-hash")).rejects.toThrow("catalog entry is unavailable");
      expect((await tx.skill.findUniqueOrThrow({ where: { id: skill.id } })).status).toBe("PENDING");
      throw new Error("ROLL_BACK_COLLISION_FIXTURE");
    }, { timeout: 60000 })).rejects.toThrow("ROLL_BACK_COLLISION_FIXTURE");
  }, 90_000);

  it("rejects production, remote connections and missing credentials before seeding", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", DATABASE_URL: isolatedTestDatabaseUrl(process.env.DATABASE_URL), DEMO_PASSWORD: "synthetic password" };
    const cases: Partial<NodeJS.ProcessEnv>[] = [{ NODE_ENV: "production" }, { VERCEL: "1" }, { DATABASE_URL: "postgresql://user:pass@example.invalid/db?sslmode=require" }, { DEMO_PASSWORD: "" }];
    for (const overrides of cases) {
      const result = spawnSync(process.execPath, ["scripts/seed-demo.mjs"], { env: { ...env, ...overrides }, encoding: "utf8", timeout: 30000 });
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain("synthetic password");
      expect(result.stdout + result.stderr).not.toContain("postgresql://");
    }
  }, 120_000);
});
