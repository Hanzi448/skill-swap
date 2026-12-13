import "server-only";

import { NextRequest } from "next/server";
import type { PrismaClient } from "../../../generated/prisma/client";
import { verifyAccessToken } from "./access-token";

export async function authenticateRequest(db: PrismaClient, request: Request, secret: string) {
  const cookies = new NextRequest(request.url, { headers: request.headers }).cookies.getAll("ss_access");
  if (cookies.length !== 1 || cookies[0].value.length > 4096) return null;
  let claims: { memberId: string; familyId: string };
  try {
    claims = await verifyAccessToken(cookies[0].value, secret);
  } catch {
    return null;
  }
  const session = await db.authSession.findFirst({
    where: { memberId: claims.memberId, familyId: claims.familyId, revokedAt: null, expiresAt: { gt: new Date() }, member: { status: "ACTIVE" } },
    select: { member: { select: { id: true, email: true, name: true, bio: true, timezone: true, location: true, remoteOk: true, onsiteOk: true, role: true, verifiedAt: true } } },
  });
  return session?.member ?? null;
}

export function isAuthorized(account: Awaited<ReturnType<typeof authenticateRequest>>, access: "account" | "verified" | "admin") {
  if (!account) return false;
  if (access === "account") return true;
  return account.verifiedAt !== null && (access !== "admin" || account.role === "ADMIN");
}
