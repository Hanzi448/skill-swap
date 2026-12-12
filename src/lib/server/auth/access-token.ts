import "server-only";

import { jwtVerify, SignJWT } from "jose";

const issuer = "skill-swap";
const audience = "skill-swap-web";

function signingKey(secret: string): Uint8Array {
  const key = new TextEncoder().encode(secret);
  if (key.byteLength < 32) throw new Error("JWT_SECRET must be at least 32 bytes");
  return key;
}

export async function createAccessToken(memberId: string, secret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(memberId)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(signingKey(secret));
}

/** Returns only a subject; callers must still check current account status and role. */
export async function verifyAccessToken(token: string, secret: string): Promise<string> {
  const { payload } = await jwtVerify(token, signingKey(secret), {
    algorithms: ["HS256"],
    issuer,
    audience,
    requiredClaims: ["sub", "iat", "exp"],
  });
  if (!payload.sub) throw new Error("Access token is missing its subject");
  return payload.sub;
}

