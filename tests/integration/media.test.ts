import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createAccessToken } from "../../src/lib/server/auth/access-token";
import { createSession } from "../../src/lib/server/auth/sessions";
import { createMediaHandler } from "../../src/lib/server/media/handler";
import { processMediaCleanup } from "../../src/lib/server/media/cleanup";
import { createMediaCleanupJobHandler } from "../../src/lib/server/media/job-handler";
import { createProfileHandler } from "../../src/lib/server/profile/handler";
import { createMarketplaceHandler } from "../../src/lib/server/marketplace/handler";

config({ path: ".env.local", quiet: true });
const secret = randomBytes(32).toString("hex"), origin = "https://app.example.invalid", suffix = randomUUID();
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=", "base64");
let db: PrismaClient, owner: string, other: string, post: string, portfolio: string, skill: string, category: string;
let cookie: string, otherCookie: string;
const upload = vi.fn(async () => ({ ok: true }));
const provider = { upload };
const request = (method: string, session = cookie, body?: Uint8Array, requestOrigin = origin) => new Request(`${origin}/api/v1/media`, { method, headers: { cookie: session, origin: requestOrigin }, ...(body ? { body: new Uint8Array(body) } : {}) });
const handler = (kind: "avatar" | "portfolio" | "post") => createMediaHandler(kind, { db, secret, appUrl: origin, provider, cloudName: "demo" });

describe("image ownership and cleanup", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
    const members = await Promise.all(["owner", "other"].map((name) => db.member.create({ data: { email: `media-${name}-${suffix}@example.invalid`, name, passwordHash: "test-only", timezone: "UTC", verifiedAt: new Date() } })));
    [owner, other] = members.map((member) => member.id);
    const sessions = await Promise.all(members.map((member) => createSession(db, member.id, member.passwordHash)));
    if (!sessions[0] || !sessions[1]) throw new Error("Unable to create test sessions");
    cookie = `ss_access=${await createAccessToken(owner, sessions[0].familyId, secret)}`;
    otherCookie = `ss_access=${await createAccessToken(other, sessions[1].familyId, secret)}`;
    category = (await db.skillCategory.create({ data: { name: `media-${suffix}` } })).id;
    skill = (await db.skill.create({ data: { categoryId: category, name: `skill-${suffix}`, status: "APPROVED" } })).id;
    post = (await db.servicePost.create({ data: { memberId: owner, skillId: skill, kind: "OFFER", title: "Offer", scope: "Test", durationMinutes: 60, mode: "REMOTE" } })).id;
    portfolio = (await db.portfolioItem.create({ data: { memberId: owner, title: "Work", description: "Example", link: "https://example.invalid" } })).id;
  });
  afterAll(async () => {
    if (!db) return;
    await db.mediaAsset.deleteMany({ where: { memberId: { in: [owner, other].filter(Boolean) } } });
    await db.portfolioItem.deleteMany({ where: { memberId: { in: [owner, other].filter(Boolean) } } });
    await db.servicePost.deleteMany({ where: { memberId: { in: [owner, other].filter(Boolean) } } });
    if (skill) await db.skill.deleteMany({ where: { id: skill } });
    if (category) await db.skillCategory.deleteMany({ where: { id: category } });
    await db.authSession.deleteMany({ where: { memberId: { in: [owner, other].filter(Boolean) } } });
    const hashes = [owner, other].filter(Boolean).map((id) => createHmac("sha256", secret).update(JSON.stringify(["media-upload", id])).digest("hex"));
    await db.rateLimit.deleteMany({ where: { keyHash: { in: hashes } } });
    await db.member.deleteMany({ where: { id: { in: [owner, other].filter(Boolean) } } });
    await db.$disconnect();
  });

  it("requires authentication, origin, ownership and supported bounded bytes", async () => {
    expect((await handler("avatar")(request("PUT", "", image))).status).toBe(401);
    expect((await handler("avatar")(request("PUT", cookie, image, "https://attacker.invalid"))).status).toBe(403);
    expect((await handler("post")(request("PUT", otherCookie, image), post)).status).toBe(404);
    expect((await handler("portfolio")(request("PUT", otherCookie, image), portfolio)).status).toBe(404);
    expect((await handler("avatar")(request("PUT", cookie, new Uint8Array([1, 2, 3])))).status).toBe(400);
    expect((await handler("avatar")(request("PUT", cookie, new Uint8Array(2 * 1024 * 1024 + 1)))).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("attaches each image, queues replacements and removes the old asset", async () => {
    for (const [kind, id] of [["avatar", undefined], ["post", post], ["portfolio", portfolio]] as const) {
      const first = await handler(kind)(request("PUT", cookie, image), id);
      expect(first.status).toBe(200);
      const firstKey = (await first.json()).data.imageUrl.split("/image/upload/")[1];
      expect((await db.mediaAsset.findUniqueOrThrow({ where: { publicId: firstKey } })).status).toBe("ACTIVE");
      expect((await handler(kind)(request("PUT", cookie, image), id)).status).toBe(200);
      expect((await db.mediaAsset.findUniqueOrThrow({ where: { publicId: firstKey } })).status).toBe("DELETE_PENDING");
      const destroy = vi.fn(async () => true);
      await processMediaCleanup(db, { destroy }, 1, new Date(), owner);
      expect(destroy).toHaveBeenCalledWith(firstKey);
      expect(await db.mediaAsset.findUnique({ where: { publicId: firstKey } })).toBeNull();
    }
  });

  it("does not attach an upload if moderation hides the post during transfer", async () => {
    let release!: () => void, started!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const uploading = new Promise<void>((resolve) => { started = resolve; });
    const delayed = createMediaHandler("post", { db, secret, appUrl: origin, cloudName: "demo", provider: { upload: async () => { started(); await waiting; return { ok: true }; } } });
    const pending = delayed(request("PUT", cookie, image), post);
    await uploading;
    await db.servicePost.update({ where: { id: post }, data: { status: "HIDDEN" } });
    release();
    expect((await pending).status).toBe(409);
    expect(await db.mediaAsset.count({ where: { memberId: owner, status: "STAGED" } })).toBe(1);
    await db.servicePost.update({ where: { id: post }, data: { status: "OPEN" } });
  });

  it("retries failed cleanup and queues assets when their records are deleted", async () => {
    const profile = createProfileHandler("portfolio-item", { db, secret, appUrl: origin });
    const market = createMarketplaceHandler("post", { db, secret, appUrl: origin });
    const portfolioKey = (await db.portfolioItem.findUniqueOrThrow({ where: { id: portfolio } })).imageKey!;
    const postKey = (await db.servicePost.findUniqueOrThrow({ where: { id: post } })).imageKey!;
    expect((await profile(request("DELETE"), portfolio)).status).toBe(204);
    expect((await market(request("DELETE"), post)).status).toBe(204);
    expect((await db.mediaAsset.findUniqueOrThrow({ where: { publicId: portfolioKey } })).status).toBe("DELETE_PENDING");
    expect((await db.mediaAsset.findUniqueOrThrow({ where: { publicId: postKey } })).status).toBe("DELETE_PENDING");
    const result = await processMediaCleanup(db, { destroy: async () => false }, 2, new Date(), owner);
    expect(result.retrying).toBe(2);
    const rows = await db.mediaAsset.findMany({ where: { publicId: { in: [postKey, portfolioKey] } } });
    expect(rows.every((row) => row.status === "DELETE_PENDING" && row.attempts === 1)).toBe(true);
  });

  it("keeps uncertain failed uploads staged for later cleanup", async () => {
    upload.mockResolvedValueOnce({ ok: false });
    expect((await handler("avatar")(request("PUT", cookie, image))).status).toBe(503);
    expect(await db.mediaAsset.count({ where: { memberId: owner, status: "STAGED" } })).toBe(2);
  });

  it("processes queued cleanup without an owner filter", async ({ skip }) => {
    if (await db.mediaAsset.count({ where: { memberId: { not: owner }, status: { in: ["STAGED", "DELETE_PENDING", "DELETING"] } } })) skip();
    const publicId = `skill-swap/${randomUUID()}`;
    await db.mediaAsset.create({ data: { publicId, memberId: owner, status: "DELETE_PENDING", cleanupAt: new Date(0) } });
    const destroy = vi.fn(async () => true);
    expect((await processMediaCleanup(db, { destroy }, 1)).deleted).toBe(1);
    expect(destroy).toHaveBeenCalledWith(publicId);
  });

  it("protects the standalone cleanup job with the cron secret", async ({ skip }) => {
    const destroy = vi.fn(async () => true);
    const cronSecret = randomBytes(32).toString("hex");
    const job = createMediaCleanupJobHandler({ db, cronSecret, provider: { destroy } });
    expect((await job(new Request(`${origin}/api/v1/internal/media-cleanup`))).status).toBe(401);
    expect((await job(new Request(`${origin}/api/v1/internal/media-cleanup`, { headers: { authorization: "Bearer incorrect" } }))).status).toBe(401);
    expect(destroy).not.toHaveBeenCalled();
    const unavailable = createMediaCleanupJobHandler({ db, cronSecret, provider: null });
    expect((await unavailable(new Request(`${origin}/api/v1/internal/media-cleanup`, { headers: { authorization: `Bearer ${cronSecret}` } }))).status).toBe(503);
    if (await db.mediaAsset.count({ where: { memberId: { not: owner }, status: { in: ["STAGED", "DELETE_PENDING", "DELETING"] } } })) skip();
    const publicId = `skill-swap/${randomUUID()}`;
    await db.mediaAsset.create({ data: { publicId, memberId: owner, status: "DELETE_PENDING", cleanupAt: new Date(0) } });
    const response = await job(new Request(`${origin}/api/v1/internal/media-cleanup`, { headers: { authorization: `Bearer ${cronSecret}` } }));
    expect(response.status).toBe(200);
    expect(destroy).toHaveBeenCalledWith(publicId);
    expect(await db.mediaAsset.findUnique({ where: { publicId } })).toBeNull();
  });
});
