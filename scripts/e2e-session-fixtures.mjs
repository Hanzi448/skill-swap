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
const created = { memberIds: [], categoryId: "", proposalId: "", suffix: "" };
async function cleanup(fixture) {
  if (!/^[0-9a-f-]{36}$/i.test(fixture.suffix) || !Array.isArray(fixture.memberIds) || fixture.memberIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Invalid fixture identifiers.");
  const members = await db.member.findMany({ where: { id: { in: fixture.memberIds } }, select: { email: true } });
  if (members.some(({ email }) => ![`session-browser-a-${fixture.suffix}@example.invalid`, `session-browser-b-${fixture.suffix}@example.invalid`].includes(email))) throw new Error("Fixture member mismatch.");
  if (fixture.categoryId) {
    const category = await db.skillCategory.findUnique({ where: { id: fixture.categoryId }, select: { name: true } });
    if (category && category.name !== `session-browser-${fixture.suffix}`) throw new Error("Fixture category mismatch.");
  }
  const where = { memberAId: { in: fixture.memberIds }, memberBId: { in: fixture.memberIds } };
  await db.notification.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.emailOutbox.deleteMany({ where: { memberId: { in: fixture.memberIds } } });
  await db.review.deleteMany({ where: { session: where } });
  await db.rescheduleRequest.deleteMany({ where: { session: where } });
  await db.session.deleteMany({ where });
  await db.proposal.updateMany({ where, data: { currentRevisionId: null } });
  await db.proposalRevision.deleteMany({ where: { proposal: where } });
  await db.proposal.deleteMany({ where });
  if (fixture.categoryId) { await db.skill.deleteMany({ where: { categoryId: fixture.categoryId } }); await db.skillCategory.deleteMany({ where: { id: fixture.categoryId } }); }
  await db.member.deleteMany({ where: { id: { in: fixture.memberIds } } });
}
try {
  if (process.argv[2] === "cleanup") await cleanup(JSON.parse(readFileSync(0, "utf8")));
  else if (process.argv[2] === "create" || process.argv[2] === "create-completed") {
    created.suffix = randomUUID();
    for (const label of ["a", "b"]) {
      const member = await db.member.create({ data: { email: `session-browser-${label}-${created.suffix}@example.invalid`, name: label === "a" ? "Session sender" : "Session recipient", passwordHash: "synthetic", timezone: "UTC", verifiedAt: new Date(), remoteOk: true } });
      created.memberIds.push(member.id);
    }
    await db.availability.createMany({ data: created.memberIds.flatMap((memberId) => Array.from({ length: 7 }, (_, weekday) => ({ memberId, weekday, startMinute: 0, endMinute: 1440 }))) });
    created.categoryId = (await db.skillCategory.create({ data: { name: `session-browser-${created.suffix}` } })).id;
    const skill = await db.skill.create({ data: { categoryId: created.categoryId, name: "Session skill", status: "APPROVED" } });
    const proposal = await db.proposal.create({ data: { memberAId: created.memberIds[0], memberBId: created.memberIds[1], status: "ACCEPTED", expiresAt: new Date(Date.now() + 86400000), acceptedAt: new Date() } });
    created.proposalId = proposal.id;
    const revision = await db.proposalRevision.create({ data: { proposalId: proposal.id, sequence: 1, authorId: created.memberIds[0], offeredSkillId: skill.id, requestedSkillId: skill.id, scope: "Practice", durationMinutes: 60, mode: "REMOTE" } });
    await db.proposal.update({ where: { id: proposal.id }, data: { currentRevisionId: revision.id } });
    let sessionId;
    if (process.argv[2] === "create-completed") {
      const endAt = new Date(Date.now() - 60000);
      const session = await db.session.create({ data: { proposalId: proposal.id, memberAId: created.memberIds[0], memberBId: created.memberIds[1], proposedById: created.memberIds[0], startAt: new Date(endAt.getTime() - 3600000), endAt, mode: "REMOTE", meetingLink: "https://example.invalid/meeting", status: "COMPLETED", confirmedAAt: endAt, confirmedBAt: endAt, completedAt: endAt } });
      sessionId = session.id;
    }
    const tokens = [];
    for (const memberId of created.memberIds) {
      const familyId = randomUUID();
      await db.authSession.create({ data: { memberId, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300000) } });
      tokens.push(await new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-web").setSubject(memberId).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode("synthetic browser test secret at least 32 bytes")));
    }
    process.stdout.write(JSON.stringify({ ...created, tokens, sessionId }));
  } else throw new Error("Unknown fixture action.");
} catch (error) {
  if ((process.argv[2] === "create" || process.argv[2] === "create-completed") && created.suffix) await cleanup(created);
  throw error;
} finally { await db.$disconnect(); await vite.close(); }
