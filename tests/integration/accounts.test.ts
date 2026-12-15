import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { loginAccount, registerAccount, requestSecurityEmail } from "../../src/lib/server/auth/accounts";
import { verifyPassword } from "../../src/lib/server/auth/credentials";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const secret = "a secure test secret at least 32 bytes";
const email = `${crypto.randomUUID()}@example.invalid`;
let db: PrismaClient;

describe("account services", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    const rows = await db.member.findMany({ where: { email }, select: { id: true } });
    const ids = rows.map((row) => row.id);
    await db.authSession.deleteMany({ where: { memberId: { in: ids } } });
    await db.authToken.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  it("atomically registers a normalized member and queues exactly one verification email", async () => {
    const input = { name: "Test Member", email: ` ${email.toUpperCase()} `, password: "valid password" };
    await Promise.all([registerAccount(db, input, secret), registerAccount(db, input, secret)]);
    const member = await db.member.findUniqueOrThrow({ where: { email } });
    expect(member.role).toBe("MEMBER");
    expect(member.verifiedAt).toBeNull();
    expect(member.timezone).toBe("UTC");
    expect(await verifyPassword(input.password, member.passwordHash)).toBe(true);
    expect(await db.authToken.count({ where: { memberId: member.id, purpose: "VERIFY" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { memberId: member.id } })).toBe(1);
    await registerAccount(db, { ...input, password: "different password" }, secret);
    expect(await verifyPassword(input.password, (await db.member.findUniqueOrThrow({ where: { email } })).passwordHash)).toBe(true);
  }, 15000);

  it("uses generic login failures and returns only safe account fields", async () => {
    expect(await loginAccount(db, { email, password: "wrong password" })).toBeNull();
    expect(await loginAccount(db, { email: `missing-${email}`, password: "wrong password" })).toBeNull();
    const result = await loginAccount(db, { email, password: "valid password" });
    expect(result?.account).toMatchObject({ email, role: "MEMBER", verifiedAt: null });
    expect(result?.account).not.toHaveProperty("passwordHash");
    const member = await db.member.findUniqueOrThrow({ where: { email } });
    await db.member.update({ where: { id: member.id }, data: { status: "SUSPENDED" } });
    expect(await loginAccount(db, { email, password: "valid password" })).toBeNull();
    await db.member.update({ where: { id: member.id }, data: { status: "ACTIVE" } });
  }, 15000);

  it("keeps requests for known and unknown addresses indistinguishable", async () => {
    expect(await requestSecurityEmail(db, { email }, "RESET", secret)).toBeUndefined();
    expect(await requestSecurityEmail(db, { email: `missing-${email}` }, "RESET", secret)).toBeUndefined();
    const member = await db.member.findUniqueOrThrow({ where: { email } });
    expect(await db.authToken.count({ where: { memberId: member.id, purpose: "RESET" } })).toBe(1);
  });

  it("rolls back registration if the outbox cannot be created", async () => {
    const badEmail = `rollback-${email}`;
    await expect(registerAccount(db, { name: "Test", email: badEmail, password: "valid password" }, "short")).rejects.toThrow();
    expect(await db.member.findUnique({ where: { email: badEmail } })).toBeNull();
  });
});
