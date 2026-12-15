import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { createServer } from "vite";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true }); config({ quiet: true });
const vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
const db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 2, connectionTimeoutMillis: 5000 }) });
const created = { memberIds: [], categoryId: "", suffix: "" };
async function cleanup(fixture) {
  if (!/^[0-9a-f-]{36}$/i.test(fixture.suffix)) throw new Error("Invalid fixture suffix.");
  const members = await db.member.findMany({ where: { id: { in: fixture.memberIds } }, select: { email: true } });
  if (members.some(({ email }) => ![`browser-viewer-${fixture.suffix}@example.invalid`, `browser-candidate-${fixture.suffix}@example.invalid`].includes(email))) throw new Error("Fixture member mismatch.");
  if (fixture.categoryId) {
    const category = await db.skillCategory.findUnique({ where: { id: fixture.categoryId }, select: { name: true } });
    if (category && category.name !== `browser-${fixture.suffix}`) throw new Error("Fixture category mismatch.");
  }
  await db.memberSkill.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  if (fixture.categoryId) { await db.skill.deleteMany({ where: { categoryId: fixture.categoryId } }); await db.skillCategory.deleteMany({ where: { id: fixture.categoryId } }); }
  await db.authSession.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.member.deleteMany({ where: { id: { in: fixture.memberIds } } });
}
try {
  if (process.argv[2] === "cleanup") {
    const fixture = JSON.parse(readFileSync(0, "utf8"));
    if (!Array.isArray(fixture.memberIds) || fixture.memberIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id)) || !/^[0-9a-f-]{36}$/i.test(fixture.categoryId)) throw new Error("Invalid fixture identifiers.");
    await cleanup(fixture);
  } else if (process.argv[2] === "create") {
    const suffix = randomUUID(); created.suffix = suffix;
    const viewer = await db.member.create({ data: { email: `browser-viewer-${suffix}@example.invalid`, name: "Match viewer", passwordHash: "synthetic", timezone: "UTC", verifiedAt: new Date() } }); created.memberIds.push(viewer.id);
    const candidate = await db.member.create({ data: { email: `browser-candidate-${suffix}@example.invalid`, name: "Match candidate", passwordHash: "synthetic", timezone: "UTC", verifiedAt: new Date(), location: `Test ${suffix}`, remoteOk: true } }); created.memberIds.push(candidate.id);
    created.categoryId = (await db.skillCategory.create({ data: { name: `browser-${suffix}` } })).id;
    const skill = await db.skill.create({ data: { categoryId: created.categoryId, name: "Browser practice", status: "APPROVED" } });
    await db.memberSkill.createMany({ data: [{ memberId: viewer.id, skillId: skill.id, kind: "WANTED", proficiency: "BEGINNER" }, { memberId: candidate.id, skillId: skill.id, kind: "OFFERED", proficiency: "ADVANCED" }] });
    const familyId = randomUUID();
    await db.authSession.create({ data: { memberId: viewer.id, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    const access = await new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-web").setSubject(viewer.id).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode("synthetic browser test secret at least 32 bytes"));
    process.stdout.write(JSON.stringify({ ...created, access }));
  } else throw new Error("Unknown fixture action.");
} catch (error) {
  if (process.argv[2] === "create") await cleanup(created);
  throw error;
} finally { await db.$disconnect(); await vite.close(); }
