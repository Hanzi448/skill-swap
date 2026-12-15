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
  if (!/^[0-9a-f-]{36}$/i.test(fixture.suffix) || !Array.isArray(fixture.memberIds) || fixture.memberIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Invalid fixture identifiers.");
  const members = await db.member.findMany({ where: { id: { in: fixture.memberIds } }, select: { email: true } });
  if (members.some(({ email }) => ![`proposal-browser-a-${fixture.suffix}@example.invalid`, `proposal-browser-b-${fixture.suffix}@example.invalid`].includes(email))) throw new Error("Fixture member mismatch.");
  if (fixture.categoryId) {
    const category = await db.skillCategory.findUnique({ where: { id: fixture.categoryId }, select: { name: true } });
    if (category && category.name !== `proposal-browser-${fixture.suffix}`) throw new Error("Fixture category mismatch.");
  }
  await db.notification.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.emailOutbox.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.proposal.updateMany({ where: { memberAId: { in: fixture.memberIds }, memberBId: { in: fixture.memberIds } }, data: { currentRevisionId: null } });
  await db.proposalRevision.deleteMany({ where: { proposal: { memberAId: { in: fixture.memberIds }, memberBId: { in: fixture.memberIds } } } });
  await db.proposal.deleteMany({ where: { memberAId: { in: fixture.memberIds }, memberBId: { in: fixture.memberIds } } });
  await db.availability.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.memberSkill.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  if (fixture.categoryId) { await db.skill.deleteMany({ where: { categoryId: fixture.categoryId } }); await db.skillCategory.deleteMany({ where: { id: fixture.categoryId } }); }
  await db.authSession.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.member.deleteMany({ where: { id: { in: fixture.memberIds } } });
}
try {
  if (process.argv[2] === "cleanup") await cleanup(JSON.parse(readFileSync(0, "utf8")));
  else if (process.argv[2] === "create") {
    created.suffix = randomUUID();
    for (const label of ["a", "b"]) {
      const member = await db.member.create({ data: { email: `proposal-browser-${label}-${created.suffix}@example.invalid`, name: label === "a" ? "Proposal sender" : "Proposal recipient", passwordHash: "synthetic", timezone: "UTC", verifiedAt: new Date(), remoteOk: true } });
      created.memberIds.push(member.id);
    }
    created.categoryId = (await db.skillCategory.create({ data: { name: `proposal-browser-${created.suffix}` } })).id;
    const skill = await db.skill.create({ data: { categoryId: created.categoryId, name: `Proposal skill ${created.suffix}`, status: "APPROVED" } });
    await db.memberSkill.createMany({ data: created.memberIds.flatMap((memberId) => ["OFFERED", "WANTED"].map((kind) => ({ memberId, skillId: skill.id, kind, proficiency: "BEGINNER" }))) });
    await db.availability.createMany({ data: created.memberIds.map((memberId) => ({ memberId, weekday: 0, startMinute: 600, endMinute: 660 })) });
    const tokens = [];
    for (const memberId of created.memberIds) {
      const familyId = randomUUID();
      await db.authSession.create({ data: { memberId, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300000) } });
      tokens.push(await new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-web").setSubject(memberId).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode("synthetic browser test secret at least 32 bytes")));
    }
    process.stdout.write(JSON.stringify({ ...created, skillId: skill.id, tokens }));
  } else throw new Error("Unknown fixture action.");
} catch (error) {
  if (process.argv[2] === "create" && created.suffix) await cleanup(created);
  throw error;
} finally { await db.$disconnect(); await vite.close(); }
