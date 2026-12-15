import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcrypt";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { createServer } from "vite";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
const db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 2, connectionTimeoutMillis: 5000 }) });
const fixture = { suffix: "", memberIds: [], categoryId: "", skillId: "", postId: "", tokens: [] };
async function cleanup(value) {
  const uuid = (id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);
  if (!uuid(value.suffix) || !Array.isArray(value.memberIds) || value.memberIds.some((id) => !uuid(id))) throw new Error("Invalid fixture identifiers.");
  const members = await db.member.findMany({ where: { id: { in: value.memberIds } }, select: { email: true } });
  if (members.some(({ email }) => !["admin", "target", "reporter"].map((name) => `moderation-browser-${name}-${value.suffix}@example.invalid`).includes(email))) throw new Error("Fixture member mismatch.");
  if (value.categoryId) {
    if (!uuid(value.categoryId)) throw new Error("Invalid category identifier.");
    const category = await db.skillCategory.findUnique({ where: { id: value.categoryId }, select: { name: true } });
    if (category && category.name !== `moderation-browser-${value.suffix}`) throw new Error("Fixture category mismatch.");
  }
  if (value.postId) {
    if (!uuid(value.postId)) throw new Error("Invalid post identifier.");
    const post = await db.servicePost.findUnique({ where: { id: value.postId }, select: { memberId: true } });
    if (post && !value.memberIds.includes(post.memberId)) throw new Error("Fixture post mismatch.");
  }
  await db.report.deleteMany({ where: { reporterId: { in: value.memberIds } } });
  await db.notification.deleteMany({ where: { memberId: { in: value.memberIds } } });
  await db.emailOutbox.deleteMany({ where: { memberId: { in: value.memberIds } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: value.memberIds } } });
  await db.servicePost.deleteMany({ where: { memberId: { in: value.memberIds } } });
  if (value.categoryId) { await db.skill.deleteMany({ where: { categoryId: value.categoryId } }); await db.skillCategory.deleteMany({ where: { id: value.categoryId } }); }
  await db.member.deleteMany({ where: { id: { in: value.memberIds } } });
}
try {
  if (process.argv[2] === "cleanup") await cleanup(JSON.parse(readFileSync(0, "utf8")));
  else if (process.argv[2] === "create") {
    fixture.suffix = randomUUID();
    const passwordHash = await bcrypt.hash("synthetic-test-password", 12);
    for (const label of ["admin", "target", "reporter"]) {
      const member = await db.member.create({ data: { email: `moderation-browser-${label}-${fixture.suffix}@example.invalid`, name: `Browser ${label}`, passwordHash, timezone: "UTC", role: label === "admin" ? "ADMIN" : "MEMBER", verifiedAt: new Date() } });
      fixture.memberIds.push(member.id);
      const familyId = randomUUID();
      await db.authSession.create({ data: { memberId: member.id, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300000) } });
      fixture.tokens.push(await new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-web").setSubject(member.id).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode("synthetic browser test secret at least 32 bytes")));
    }
    fixture.categoryId = (await db.skillCategory.create({ data: { name: `moderation-browser-${fixture.suffix}` } })).id;
    fixture.skillId = (await db.skill.create({ data: { categoryId: fixture.categoryId, name: "fixture", status: "APPROVED" } })).id;
    fixture.postId = (await db.servicePost.create({ data: { memberId: fixture.memberIds[1], skillId: fixture.skillId, kind: "OFFER", title: "Browser moderation offer", scope: "Synthetic example", durationMinutes: 60, mode: "REMOTE" } })).id;
    process.stdout.write(JSON.stringify(fixture));
  } else throw new Error("Unknown fixture action.");
} catch (error) {
  if (process.argv[2] === "create" && fixture.suffix) await cleanup(fixture);
  throw error;
} finally { await db.$disconnect(); await vite.close(); }
