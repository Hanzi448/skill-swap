import "server-only";

import { db } from "../db";
import { createAuthRequestHandler, trustedClientIp } from "./request-handler";
import { createSessionRequestHandler } from "./session-handler";
import type { AuthRateLimitAction } from "./rate-limit-policy";

export function authRoute(action: AuthRateLimitAction) {
  return createAuthRequestHandler(action, {
    db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "",
    secureCookies: process.env.NODE_ENV === "production", clientIp: trustedClientIp,
  });
}

export function sessionRoute(action: "refresh" | "logout") {
  return createSessionRequestHandler(action, {
    db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "",
    secureCookies: process.env.NODE_ENV === "production",
  });
}
