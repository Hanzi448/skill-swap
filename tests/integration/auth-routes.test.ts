import { createHmac, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { isolatedTestDatabaseUrl } from "../../src/lib/database-url";
import { createOpaqueToken, hashPassword } from "../../src/lib/server/auth/credentials";
import { processSecurityEmailBatch } from "../../src/lib/server/email/security-outbox";
import { authRateLimits, type AuthRateLimitAction } from "../../src/lib/server/auth/rate-limit-policy";
import { createAuthRequestHandler, vercelClientIp } from "../../src/lib/server/auth/request-handler";
import { createSessionRequestHandler } from "../../src/lib/server/auth/session-handler";
import { authenticateRequest, isAuthorized } from "../../src/lib/server/auth/authorization";
import { createMeHandler } from "../../src/lib/server/auth/me-handler";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
const secret = randomBytes(32).toString("hex");
const email = `${crypto.randomUUID()}@example.invalid`;
const registeredEmail = `new-member-${email}`;
const ip = "192.0.2.123";
const origin = "https://app.example.invalid";
const keys = new Set<string>();
let db: PrismaClient;

function track(action: AuthRateLimitAction, kind: "ip" | "email" | "token", subject: string) {
  keys.add(createHmac("sha256", secret).update(JSON.stringify([`auth:${action}:${kind}`, subject])).digest("hex"));
}
function request(body: unknown, options: { origin?: string; cookie?: string } = {}) {
  return new Request(`${origin}/api/v1/auth/test`, {
    method: "POST", headers: { origin: options.origin ?? origin, "content-type": "application/json", ...(options.cookie ? { cookie: options.cookie } : {}) },
    body: JSON.stringify(body),
  });
}
function dependencies() {
  return { db, secret, appUrl: origin, secureCookies: true, clientIp: () => ip };
}

describe("authentication request handlers", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ options: "-c timezone=UTC", connectionString: isolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 5, connectionTimeoutMillis: 5000 }) });
  });
  afterAll(async () => {
    if (!db) return;
    const ids = (await db.member.findMany({ where: { email: { in: [email, registeredEmail] } }, select: { id: true } })).map((row) => row.id);
    await db.authSession.deleteMany({ where: { memberId: { in: ids } } });
    await db.authToken.deleteMany({ where: { memberId: { in: ids } } });
    await db.emailOutbox.deleteMany({ where: { memberId: { in: ids } } });
    await db.member.deleteMany({ where: { id: { in: ids } } });
    await db.rateLimit.deleteMany({ where: { keyHash: { in: [...keys] } } });
    await db.$disconnect();
  });

  it("enforces every configured action before account operations and returns generic 429 responses", async () => {
    for (const action of Object.keys(authRateLimits) as AuthRateLimitAction[]) {
      const policy = authRateLimits[action];
      const subject = policy.subject === "token" ? createOpaqueToken() : `${action}-${email}`;
      track(action, "ip", ip);
      track(action, policy.subject, subject);
      const body = policy.subject === "token" ? { token: subject } : { email: subject };
      const handle = createAuthRequestHandler(action, dependencies());
      for (let i = 0; i < policy.subjectLimit; i++) expect((await handle(request(body))).status).not.toBe(429);
      const limited = await handle(request(body));
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(await limited.json()).toEqual({ error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." } });
    }
  }, 20000);

  it("rejects cross-origin and missing trusted IP requests before invoking services", async () => {
    const handle = createAuthRequestHandler("register", dependencies());
    expect((await handle(request({ email, name: "Test", password: "valid password" }, { origin: "https://attacker.invalid" }))).status).toBe(403);
    const unavailable = createAuthRequestHandler("register", { ...dependencies(), clientIp: () => null });
    expect((await unavailable(request({ email, name: "Test", password: "valid password" }))).status).toBe(503);
    expect(await db.member.findUnique({ where: { email } })).toBeNull();
    expect(vercelClientIp(new Request(origin, { headers: { "x-vercel-forwarded-for": "192.0.2.1" } }))).toBeNull();
  });

  it("issues protected cookies, rotates refresh tokens, and revokes them on logout", async () => {
    await db.member.create({ data: { email, name: "Test", passwordHash: await hashPassword("valid password"), timezone: "UTC" } });
    track("login", "ip", ip);
    track("login", "email", email);
    const login = await createAuthRequestHandler("login", dependencies())(request({ email, password: "valid password" }));
    expect(login.status).toBe(200);
    expect(JSON.stringify(await login.json())).not.toContain("token");
    const cookies = login.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.every((cookie) => cookie.includes("HttpOnly") && cookie.includes("Secure") && cookie.includes("SameSite=lax"))).toBe(true);
    const refreshCookie = cookies.find((cookie) => cookie.startsWith("ss_refresh="))!.split(";")[0];
    const accessCookie = cookies.find((cookie) => cookie.startsWith("ss_access="))!.split(";")[0];
    const accountRequest = (cookie = accessCookie) => new Request(`${origin}/api/v1/me`, { headers: { cookie } });
    const me = createMeHandler(db, secret);
    expect((await me(accountRequest(""))).status).toBe(401);
    expect((await me(accountRequest("ss_access=invalid"))).status).toBe(401);
    const accountResponse = await me(accountRequest());
    expect(accountResponse.status).toBe(200);
    expect(accountResponse.headers.get("cache-control")).toBe("no-store");
    const accountBody = await accountResponse.json();
    expect(accountBody.data.email).toBe(email);
    expect(JSON.stringify(accountBody)).not.toContain("passwordHash");
    let account = await authenticateRequest(db, accountRequest(), secret);
    expect(isAuthorized(account, "account")).toBe(true);
    expect(isAuthorized(account, "verified")).toBe(false);
    await db.member.update({ where: { email }, data: { role: "ADMIN", verifiedAt: new Date() } });
    account = await authenticateRequest(db, accountRequest(), secret);
    expect(isAuthorized(account, "admin")).toBe(true);
    await db.member.update({ where: { email }, data: { role: "MEMBER", status: "SUSPENDED" } });
    expect((await me(accountRequest())).status).toBe(401);
    await db.member.update({ where: { email }, data: { status: "ACTIVE" } });
    expect(isAuthorized(await authenticateRequest(db, accountRequest(), secret), "admin")).toBe(false);
    const refresh = createSessionRequestHandler("refresh", dependencies());
    expect((await refresh(request({}, { cookie: refreshCookie, origin: "https://attacker.invalid" }))).status).toBe(403);
    // A framework request may already have a consumed body; cookie parsing only needs headers.
    const refreshRequest = request({}, { cookie: refreshCookie });
    await refreshRequest.text();
    const refreshed = await refresh(refreshRequest);
    expect(refreshed.status).toBe(200);
    expect((await me(accountRequest())).status).toBe(200);
    const rotatedCookie = refreshed.headers.getSetCookie().find((cookie) => cookie.startsWith("ss_refresh="))!.split(";")[0];
    expect(rotatedCookie).not.toBe(refreshCookie);
    const logout = createSessionRequestHandler("logout", dependencies());
    const response = await logout(request({}, { cookie: rotatedCookie }));
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect((await me(accountRequest())).status).toBe(401);
    expect((await refresh(request({}, { cookie: rotatedCookie }))).status).toBe(401);
  }, 15000);

  it("registers, verifies, and resets credentials using links from the security email worker", async () => {
    track("register", "ip", ip);
    track("register", "email", registeredEmail);
    const registration = await createAuthRequestHandler("register", dependencies())(request({ email: registeredEmail, name: "New Member", password: "valid password" }));
    expect(registration.status).toBe(200);
    const member = await db.member.findUniqueOrThrow({ where: { email: registeredEmail } });
    async function deliveredToken(expectedPath: string) {
      let message: { to: string; text: string } | undefined;
      const result = await processSecurityEmailBatch(db, {
        memberId: member.id, secret, appUrl: origin, limit: 1,
        transport: { send: async (email) => { message = email; return { ok: true, providerId: "test-delivery" }; } },
      });
      expect(result).toMatchObject({ processed: 1, sent: 1 });
      expect(message?.to).toBe(registeredEmail);
      const link = new URL(message!.text.match(/https:\/\/\S+/)![0]);
      expect(link.origin).toBe(origin);
      expect(link.pathname).toBe(expectedPath);
      expect(link.search).toBe("");
      const token = new URLSearchParams(link.hash.slice(1)).get("token");
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      return token!;
    }
    const verificationToken = await deliveredToken("/verify-email");
    track("verify", "ip", ip);
    track("verify", "token", verificationToken);
    const verify = createAuthRequestHandler("verify", dependencies());
    expect((await verify(request({ token: verificationToken }))).status).toBe(200);
    expect((await verify(request({ token: verificationToken }))).status).toBe(400);
    expect((await db.member.findUniqueOrThrow({ where: { id: member.id } })).verifiedAt).not.toBeNull();
    track("forgot-password", "ip", ip);
    track("forgot-password", "email", registeredEmail);
    expect((await createAuthRequestHandler("forgot-password", dependencies())(request({ email: registeredEmail }))).status).toBe(200);
    const resetToken = await deliveredToken("/reset-password");
    track("login", "ip", ip);
    track("login", "email", registeredEmail);
    const oldLogin = await createAuthRequestHandler("login", dependencies())(request({ email: registeredEmail, password: "valid password" }));
    const oldAccess = oldLogin.headers.getSetCookie().find((cookie) => cookie.startsWith("ss_access="))!.split(";")[0];
    const accountRequest = new Request(`${origin}/api/v1/me`, { headers: { cookie: oldAccess } });
    expect((await createMeHandler(db, secret)(accountRequest)).status).toBe(200);
    track("reset-password", "ip", ip);
    track("reset-password", "token", resetToken);
    expect((await createAuthRequestHandler("reset-password", dependencies())(request({ token: resetToken, newPassword: "replacement password" }))).status).toBe(200);
    expect((await createAuthRequestHandler("reset-password", dependencies())(request({ token: resetToken, newPassword: "another password" }))).status).toBe(400);
    expect((await createMeHandler(db, secret)(accountRequest)).status).toBe(401);
    track("login", "ip", ip);
    track("login", "email", registeredEmail);
    expect((await createAuthRequestHandler("login", dependencies())(request({ email: registeredEmail, password: "valid password" }))).status).toBe(401);
    expect((await createAuthRequestHandler("login", dependencies())(request({ email: registeredEmail, password: "replacement password" }))).status).toBe(200);
  }, 15000);
});
