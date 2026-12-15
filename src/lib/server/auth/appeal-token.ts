import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { NextRequest } from "next/server";
import type { PrismaClient } from "../../../generated/prisma/client";

function signingKey(secret: string) {
  const key = new TextEncoder().encode(secret);
  if (key.byteLength < 32) throw new Error("JWT_SECRET must be at least 32 bytes");
  return key;
}

export async function createAppealToken(memberId: string, familyId: string, secret: string) {
  return new SignJWT({ familyId }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer("skill-swap").setAudience("skill-swap-suspension-appeal").setSubject(memberId).setIssuedAt().setExpirationTime("15m").sign(signingKey(secret));
}

export async function authenticateAppeal(db: PrismaClient, request: Request, secret: string) {
  const cookies = new NextRequest(request.url, { headers: request.headers }).cookies.getAll("ss_appeal");
  if (cookies.length !== 1 || cookies[0].value.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(cookies[0].value, signingKey(secret), { algorithms: ["HS256"], issuer: "skill-swap", audience: "skill-swap-suspension-appeal", requiredClaims: ["sub", "iat", "exp"] });
    if (!payload.sub || typeof payload.familyId !== "string") return null;
    const session = await db.authSession.findFirst({ where: { memberId: payload.sub, familyId: payload.familyId, revokedAt: null, expiresAt: { gt: new Date() }, member: { status: "SUSPENDED" } }, select: { memberId: true, familyId: true } });
    return session;
  } catch { return null; }
}
