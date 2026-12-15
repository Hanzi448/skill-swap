import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { seedCatalog } from "../../prisma/seed-catalog";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

let client: PrismaClient;
const memberData = () => ({
  email: `integration-${crypto.randomUUID()}@example.invalid`,
  passwordHash: "synthetic-test-hash", name: "Integration test", timezone: "UTC",
});

describe("PostgreSQL database constraints", () => {
  beforeAll(() => {
    const url = isolatedTestDatabaseUrl(process.env.DATABASE_URL);
    client = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: url, max: 2, connectionTimeoutMillis: 5000 }) });
  });

  afterAll(async () => {
    await client?.$disconnect();
  });

  it("installs the documented check constraints", async () => {
    const checks = await client.$queryRaw<{ conname: string; convalidated: boolean }[]>`
      SELECT conname, convalidated FROM pg_constraint
      WHERE contype = 'c' AND connamespace = current_schema()::regnamespace
    `;
    const validNames = checks.filter((check) => check.convalidated).map((check) => check.conname);
    expect(validNames).toEqual(expect.arrayContaining([
      "Availability_valid_interval_chk", "ServicePost_duration_chk", "ProposalRevision_duration_chk",
      "Proposal_distinct_members_chk", "Session_valid_interval_chk", "RescheduleRequest_valid_interval_chk",
      "Review_rating_chk", "Report_one_target_chk",
    ]));
  });

  it("can use the search and booking indexes", async () => {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
      const search = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`
        EXPLAIN SELECT id FROM "ServicePost"
        WHERE "skillId" = '00000000-0000-0000-0000-000000000000' AND status = 'OPEN'
      `;
      // The planner may prefer the member/status index for a tiny empty table.
      // Test the skill-leading index independently instead of requiring a particular cost choice.
      const skillSearch = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`
        EXPLAIN SELECT id FROM "ServicePost"
        WHERE "skillId" = '00000000-0000-0000-0000-000000000000'
      `;
      const bookingA = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`
        EXPLAIN SELECT id FROM "Session" WHERE "memberAId" = '00000000-0000-0000-0000-000000000000'
          AND status = 'CONFIRMED' AND "startAt" < '2030-01-01T01:00:00Z' AND "endAt" > '2030-01-01T00:00:00Z'
      `;
      const bookingB = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`
        EXPLAIN SELECT id FROM "Session" WHERE "memberBId" = '00000000-0000-0000-0000-000000000000'
          AND status = 'CONFIRMED' AND "startAt" < '2030-01-01T01:00:00Z' AND "endAt" > '2030-01-01T00:00:00Z'
      `;
      // The planner can prefer either status/time index for an almost empty table.
      const memberAIndex = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`EXPLAIN SELECT id FROM "Session" WHERE "memberAId" = '00000000-0000-0000-0000-000000000000'`;
      const memberBIndex = await tx.$queryRaw<{ "QUERY PLAN": string }[]>`EXPLAIN SELECT id FROM "Session" WHERE "memberBId" = '00000000-0000-0000-0000-000000000000'`;
      expect(search.map((row) => row["QUERY PLAN"]).join(" ")).toMatch(/Index (?:Only )?Scan|Bitmap Index Scan/);
      expect(skillSearch.map((row) => row["QUERY PLAN"]).join(" ")).toContain("ServicePost_skillId_status_idx");
      expect(bookingA.map((row) => row["QUERY PLAN"]).join(" ")).toMatch(/Index (?:Only )?Scan|Bitmap Index Scan/);
      expect(bookingB.map((row) => row["QUERY PLAN"]).join(" ")).toMatch(/Index (?:Only )?Scan|Bitmap Index Scan/);
      expect(memberAIndex.map((row) => row["QUERY PLAN"]).join(" ")).toContain("Session_memberAId_status_startAt_endAt_idx");
      expect(memberBIndex.map((row) => row["QUERY PLAN"]).join(" ")).toContain("Session_memberBId_status_startAt_endAt_idx");
    });
  });

  it("enforces unique member emails", async () => {
    const rollback = new Error("ROLL_BACK_TEST_FIXTURES");
    await expect(client.$transaction(async (tx) => {
      const member = await tx.member.create({ data: memberData() });
      await expect(tx.member.create({ data: { ...memberData(), email: member.email } })).rejects.toThrow();
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it("enforces availability checks", async () => {
    const rollback = new Error("ROLL_BACK_TEST_FIXTURES");
    await expect(client.$transaction(async (tx) => {
      const member = await tx.member.create({ data: memberData() });
      await expect(tx.availability.create({ data: {
        memberId: member.id, weekday: 7, startMinute: 0, endMinute: 30,
      } })).rejects.toThrow();
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it("enforces foreign keys", async () => {
    const rollback = new Error("ROLL_BACK_TEST_FIXTURES");
    await expect(client.$transaction(async (tx) => {
      await tx.member.create({ data: memberData() });
      await expect(tx.availability.create({ data: {
        memberId: crypto.randomUUID(), weekday: 0, startMinute: 0, endMinute: 30,
      } })).rejects.toThrow();
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it("seeds idempotently and rolls back fixtures", async () => {
    const rollback = new Error("ROLL_BACK_TEST_FIXTURES");
    const category = `fixture-${crypto.randomUUID()}`;
    await expect(client.$transaction(async (tx) => {
      const member = await tx.member.create({ data: memberData() });
      await tx.availability.create({ data: { memberId: member.id, weekday: 0, startMinute: 0, endMinute: 30 } });
      await seedCatalog(tx, [category]);
      await seedCatalog(tx, [category]);
      expect(await tx.skillCategory.count({ where: { name: category } })).toBe(1);
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await client.skillCategory.count({ where: { name: category } })).toBe(0);
  });
});
