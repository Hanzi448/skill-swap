import "server-only";

import { NextRequest, NextResponse } from "next/server";
import type { PrismaClient } from "../../../generated/prisma/client";
import { verifyInput } from "../../validation/auth";
import { createAccessToken } from "./access-token";
import { isAllowedMutationOrigin } from "./origin";
import { revokeSessionFamily, rotateSession } from "./sessions";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string; secureCookies: boolean };

function failure(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

function clearCookies(response: NextResponse, secure: boolean) {
  response.cookies.set("ss_access", "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  response.cookies.set("ss_refresh", "", { httpOnly: true, secure, sameSite: "lax", path: "/api/v1/auth", maxAge: 0 });
  return response;
}

export function createSessionRequestHandler(action: "refresh" | "logout", deps: Dependencies) {
  return async function handle(request: Request): Promise<Response> {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return failure(403, "FORBIDDEN", "Request origin is not allowed.");
      const cookies = new NextRequest(request.url, { headers: request.headers }).cookies.getAll("ss_refresh");
      const token = cookies.length === 1 ? cookies[0].value : undefined;
      const parsed = verifyInput.safeParse({ token });
      if (action === "logout") {
        if (parsed.success) await revokeSessionFamily(deps.db, parsed.data.token);
        return clearCookies(new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } }), deps.secureCookies);
      }
      if (!parsed.success) return clearCookies(failure(401, "UNAUTHENTICATED", "Authentication is required."), deps.secureCookies);
      // Fail before rotating if the signing key is misconfigured.
      if (Buffer.byteLength(deps.secret, "utf8") < 32) throw new Error("Invalid JWT secret");
      const rotated = await rotateSession(deps.db, parsed.data.token);
      if (!rotated) return clearCookies(failure(401, "UNAUTHENTICATED", "Authentication is required."), deps.secureCookies);
      const access = await createAccessToken(rotated.memberId, rotated.familyId, deps.secret);
      const response = NextResponse.json({ data: { message: "Session refreshed." } }, { headers: { "Cache-Control": "no-store" } });
      response.cookies.set("ss_access", access, { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/", maxAge: 15 * 60 });
      response.cookies.set("ss_refresh", rotated.token, { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/api/v1/auth", expires: rotated.expiresAt });
      return response;
    } catch {
      return failure(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
