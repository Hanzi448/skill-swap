import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { createServer } from "vite";
import { isolatedTestDatabaseUrl } from "../src/lib/database-url.ts";

config({ path: ".env.local", quiet: true });
const vite = await createServer({ configFile: "vitest.config.mts", server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
const { PrismaClient } = await vite.ssrLoadModule("/src/generated/prisma/client.ts");
const { cloudinaryConfig, createCloudinaryClient } = await vite.ssrLoadModule("/src/lib/server/media/cloudinary.ts");
const { processMediaCleanup } = await vite.ssrLoadModule("/src/lib/server/media/cleanup.ts");
const db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 2, connectionTimeoutMillis: 5000 }) });
const secret = "synthetic browser test secret at least 32 bytes";
const fixture = { suffix: "", memberId: "", categoryId: "", skillId: "", postId: "", portfolioId: "", token: "" };

async function cleanup(value) {
  if (!/^[0-9a-f-]{36}$/i.test(value.suffix) || !/^[0-9a-f-]{36}$/i.test(value.memberId)) throw new Error("Invalid fixture identifiers.");
  const member = await db.member.findUnique({ where: { id: value.memberId }, select: { email: true } });
  if (member?.email !== `media-browser-${value.suffix}@example.invalid`) throw new Error("Fixture member mismatch.");
  const category = await db.skillCategory.findUnique({ where: { id: value.categoryId }, select: { name: true } });
  if (category?.name !== `media-browser-${value.suffix}`) throw new Error("Fixture category mismatch.");
  const pendingElsewhere = await db.mediaAsset.count({ where: { memberId: { not: value.memberId }, status: { in: ["STAGED", "DELETE_PENDING", "DELETING"] } } });
  if (pendingElsewhere) throw new Error("Other test media is queued; refusing broad cleanup.");
  const staged = await db.mediaAsset.findMany({ where: { memberId: value.memberId, status: { in: ["STAGED", "DELETING"] } }, select: { publicId: true } });
  if (staged.length) throw new Error(`Uncertain test uploads need later cleanup: ${staged.map((item) => item.publicId).join(", ")}`);
  const cloud = cloudinaryConfig(process.env);
  if (!cloud) throw new Error("Cloudinary configuration missing.");
  await db.mediaAsset.updateMany({ where: { memberId: value.memberId, status: "ACTIVE" }, data: { status: "DELETE_PENDING", cleanupAt: new Date() } });
  await processMediaCleanup(db, createCloudinaryClient(cloud), 20, new Date(), value.memberId);
  const remaining = await db.mediaAsset.findMany({ where: { memberId: value.memberId }, select: { publicId: true } });
  if (remaining.length) throw new Error(`Test media cleanup was not confirmed: ${remaining.map((item) => item.publicId).join(", ")}`);
  await db.portfolioItem.deleteMany({ where: { memberId: value.memberId } });
  await db.servicePost.deleteMany({ where: { memberId: value.memberId } });
  await db.skill.deleteMany({ where: { categoryId: value.categoryId } });
  await db.skillCategory.deleteMany({ where: { id: value.categoryId, name: `media-browser-${value.suffix}` } });
  await db.authSession.deleteMany({ where: { memberId: value.memberId } });
  const keyHash = createHmac("sha256", secret).update(JSON.stringify(["media-upload", value.memberId])).digest("hex");
  await db.rateLimit.deleteMany({ where: { keyHash } });
  await db.member.delete({ where: { id: value.memberId } });
}

try {
  if (process.argv[2] === "create") {
    fixture.suffix = randomUUID();
    const familyId = randomUUID();
    await db.$transaction(async (tx) => {
      fixture.memberId = (await tx.member.create({ data: { email: `media-browser-${fixture.suffix}@example.invalid`, name: "Media Test", passwordHash: "synthetic", timezone: "UTC", verifiedAt: new Date(), remoteOk: true } })).id;
      fixture.categoryId = (await tx.skillCategory.create({ data: { name: `media-browser-${fixture.suffix}` } })).id;
      fixture.skillId = (await tx.skill.create({ data: { categoryId: fixture.categoryId, name: "Media test", status: "APPROVED" } })).id;
      fixture.postId = (await tx.servicePost.create({ data: { memberId: fixture.memberId, skillId: fixture.skillId, kind: "OFFER", title: "Media test post", scope: "Synthetic", durationMinutes: 60, mode: "REMOTE" } })).id;
      fixture.portfolioId = (await tx.portfolioItem.create({ data: { memberId: fixture.memberId, title: "Media test portfolio", description: "Synthetic", link: "https://example.invalid" } })).id;
      await tx.authSession.create({ data: { memberId: fixture.memberId, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    });
    fixture.token = await new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-web").setSubject(fixture.memberId).setIssuedAt().setExpirationTime("15m").sign(new TextEncoder().encode(secret));
    process.stdout.write(JSON.stringify(fixture));
  } else if (process.argv[2] === "cleanup") {
    await cleanup(JSON.parse(readFileSync(0, "utf8")));
  } else throw new Error("Unknown fixture action.");
} finally { await db.$disconnect(); await vite.close(); }
