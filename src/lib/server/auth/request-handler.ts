import "server-only";

import { isIP } from "node:net";
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { PrismaClient } from "../../../generated/prisma/client";
import { emailInput, loginInput, registerInput, resetPasswordInput, verifyInput } from "../../validation/auth";
import { resetPassword, verifyEmail } from "./account-tokens";
import { loginAccount, registerAccount, requestSecurityEmail } from "./accounts";
import { createAccessToken } from "./access-token";
import { isAllowedMutationOrigin } from "./origin";
import { consumeAuthRateLimit, type AuthRateLimitAction } from "./rate-limit-policy";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string; secureCookies: boolean; clientIp: (request: Request) => string | null };
const bodyLimit = 8192;

/** Vercel documents this header as platform-controlled; other runtimes fail closed. */
export function vercelClientIp(request: Request): string | null {
  if (process.env.VERCEL !== "1" || process.env.NODE_ENV !== "production") return null;
  const value = request.headers.get("x-vercel-forwarded-for");
  return value && isIP(value) && !value.includes("%") ? value : null;
}

/** The optional local proxy signs the socket IP; arbitrary local headers are rejected. */
export function trustedClientIp(request: Request): string | null {
  const vercel = vercelClientIp(request);
  if (vercel) return vercel;
  const secret = process.env.SKILLSWAP_LOCAL_PROXY_SECRET;
  if (process.env.NODE_ENV !== "development" || !secret || Buffer.byteLength(secret, "utf8") < 32) return null;
  const ip = request.headers.get("x-skillswap-dev-ip");
  const timestamp = request.headers.get("x-skillswap-dev-time");
  const signature = request.headers.get("x-skillswap-dev-signature");
  if (!ip || !isIP(ip) || ip.includes("%") || !timestamp || !/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 30_000 || !signature || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const url = new URL(request.url);
  const payload = JSON.stringify([request.method, url.pathname + url.search, ip, timestamp]);
  const expected = createHmac("sha256", secret).update(payload).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex")) ? ip : null;
}

function error(status: number, code: string, message: string, headers?: HeadersInit) {
  return NextResponse.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...Object.fromEntries(new Headers(headers)) } });
}

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > bodyLimit) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Requests are checked against origin and both rate-limit buckets before business logic. */
export function createAuthRequestHandler(action: AuthRateLimitAction, deps: Dependencies) {
  return async function handle(request: Request): Promise<Response> {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return error(403, "FORBIDDEN", "Request origin is not allowed.");
      const ip = deps.clientIp(request);
      if (!ip || !isIP(ip) || ip.includes("%")) return error(503, "UNAVAILABLE", "Authentication is temporarily unavailable.");
      const input = await readBody(request);
      const record = input !== null && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
      const subject = action === "verify" || action === "reset-password" ? record.token : record.email;
      const decision = await consumeAuthRateLimit(deps.db, { action, ip, subject, secret: deps.secret });
      if (!decision.allowed) {
        return decision.reason === "rate_limited"
          ? error(429, "RATE_LIMITED", "Too many attempts. Try again later.", { "Retry-After": String(decision.retryAfterSeconds) })
          : error(400, "INVALID_INPUT", "Invalid request.");
      }
      const schema = action === "register" ? registerInput : action === "login" ? loginInput : action === "verify" ? verifyInput : action === "reset-password" ? resetPasswordInput : emailInput;
      const parsed = schema.safeParse(input);
      if (!parsed.success) return error(400, "INVALID_INPUT", "Invalid request.");

      if (action === "register") {
        await registerAccount(deps.db, input, deps.secret);
      } else if (action === "login") {
        const result = await loginAccount(deps.db, input);
        if (!result) return error(401, "UNAUTHENTICATED", "Invalid email or password.");
        const access = await createAccessToken(result.account.id, result.session.familyId, deps.secret);
        const response = NextResponse.json({ data: result.account }, { headers: { "Cache-Control": "no-store" } });
        response.cookies.set("ss_access", access, { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/", maxAge: 15 * 60 });
        response.cookies.set("ss_refresh", result.session.token, { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/api/v1/auth", expires: result.session.expiresAt });
        return response;
      } else if (action === "resend-verification" || action === "forgot-password") {
        await requestSecurityEmail(deps.db, input, action === "forgot-password" ? "RESET" : "VERIFY", deps.secret);
      } else if (action === "verify") {
        const token = verifyInput.parse(input).token;
        if (!await verifyEmail(deps.db, token)) return error(400, "INVALID_TOKEN", "The token is invalid or expired.");
      } else {
        const { token, newPassword } = resetPasswordInput.parse(input);
        if (!await resetPassword(deps.db, token, newPassword)) return error(400, "INVALID_TOKEN", "The token is invalid or expired.");
      }
      return NextResponse.json({ data: { message: action === "register" || action === "resend-verification" || action === "forgot-password" ? "If eligible, a security email has been queued for delivery." : "Request completed." } }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return error(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
