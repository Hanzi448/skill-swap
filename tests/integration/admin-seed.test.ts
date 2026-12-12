import { PrismaPg } from "@prisma/adapter-pg";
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
let db: PrismaClient;

describe("secure administrator seed foundation", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    const ids = (await db.member.findMany({ where: { email: { in: [adminEmail, memberEmail] } }, select: { id: true } })).map((row) => row.id);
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
});
