import { PrismaPg } from "@prisma/adapter-pg";
import { spawnSync } from "node:child_process";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { seedAdmin } from "../../src/lib/server/auth/admin-seed";
import { verifyPassword } from "../../src/lib/server/auth/credentials";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const secret = "a secure test secret at least 32 bytes";
const adminEmail = `${crypto.randomUUID()}@example.invalid`;
const memberEmail = `${crypto.randomUUID()}@example.invalid`;
const runnerEmail = `${crypto.randomUUID()}@example.invalid`;
const runnerMemberEmail = `${crypto.randomUUID()}@example.invalid`;
let db: PrismaClient;

describe("secure administrator seed foundation", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    const ids = (await db.member.findMany({ where: { email: { in: [adminEmail, memberEmail, runnerEmail, runnerMemberEmail] } }, select: { id: true } })).map((row) => row.id);
    await db.authToken.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("creates an unverified admin once and never resets an existing password", async () => {
    const credentials = { name: "Administrator", email: adminEmail, password: "admin password" };
    expect(await seedAdmin(db, credentials, secret)).toBe("created");
    expect(await seedAdmin(db, { ...credentials, password: "different password" }, secret)).toBe("exists");
    const admin = await db.member.findUniqueOrThrow({ where: { email: adminEmail } });
    expect(admin.role).toBe("ADMIN");
    expect(admin.verifiedAt).toBeNull();
    expect(await verifyPassword(credentials.password, admin.passwordHash)).toBe(true);
    expect(await db.emailOutbox.count({ where: { memberId: admin.id, template: "security.verify" } })).toBe(1);
  });

  it("refuses to promote an existing member", async () => {
    await db.member.create({ data: { name: "Member", email: memberEmail, passwordHash: "test-only", timezone: "UTC" } });
    expect(await seedAdmin(db, { name: "Administrator", email: memberEmail, password: "admin password" }, secret)).toBe("conflict");
    expect((await db.member.findUniqueOrThrow({ where: { email: memberEmail } })).role).toBe("MEMBER");
  });

  it("runs explicitly against the local test database and refuses production or remote targets", async () => {
    const password = "runner test password";
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", DATABASE_URL: isolatedTestDatabaseUrl(process.env.DATABASE_URL), JWT_SECRET: secret, ADMIN_EMAIL: runnerEmail, ADMIN_PASSWORD: password };
    const run = (overrides: Partial<NodeJS.ProcessEnv> = {}) => spawnSync(process.execPath, ["scripts/seed-admin.mjs"], { env: { ...env, ...overrides, NODE_ENV: overrides.NODE_ENV ?? "test" }, encoding: "utf8", timeout: 30_000 });

    const created = run();
    expect(created.status, created.stderr).toBe(0);
    expect(created.stdout).toContain("Admin created");
    const repeated = run({ ADMIN_PASSWORD: "different password" });
    expect(repeated.status, repeated.stderr).toBe(0);
    expect(repeated.stdout).toContain("already exists");
    const admin = await db.member.findUniqueOrThrow({ where: { email: runnerEmail } });
    expect(admin.role).toBe("ADMIN");
    expect(admin.verifiedAt).toBeNull();
    expect(await verifyPassword(password, admin.passwordHash)).toBe(true);
    expect(await db.emailOutbox.count({ where: { memberId: admin.id, template: "security.verify" } })).toBe(1);

    await db.member.create({ data: { name: "Member", email: runnerMemberEmail, passwordHash: "test-only", timezone: "UTC" } });
    const conflict = run({ ADMIN_EMAIL: runnerMemberEmail });
    expect(conflict.status).toBe(1);
    expect((await db.member.findUniqueOrThrow({ where: { email: runnerMemberEmail } })).role).toBe("MEMBER");

    for (const rejected of [run({ NODE_ENV: "production" }), run({ DATABASE_URL: "postgresql://user:password@example.invalid/db?sslmode=require" })]) {
      expect(rejected.status).toBe(1);
      expect(rejected.stdout + rejected.stderr).not.toContain(password);
      expect(rejected.stdout + rejected.stderr).not.toContain("postgresql://");
    }
  }, 120_000);
});
