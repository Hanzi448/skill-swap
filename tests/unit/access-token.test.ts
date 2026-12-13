import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { createAccessToken, verifyAccessToken } from "../../src/lib/server/auth/access-token";

const secret = "test-secret-with-at-least-32-bytes";

describe("access tokens", () => {
  it("verifies an issued token and rejects an incorrect signing key", async () => {
    const token = await createAccessToken("member-id", "family-id", secret);
    await expect(verifyAccessToken(token, secret)).resolves.toEqual({ memberId: "member-id", familyId: "family-id" });
    await expect(verifyAccessToken(token, "another-test-secret-with-32-bytes")).rejects.toThrow();
  });

  it("rejects expired tokens and tokens with the wrong audience", async () => {
    const key = new TextEncoder().encode(secret);
    const token = (audience: string, expiration: string) => new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("skill-swap")
      .setAudience(audience)
      .setSubject("member-id")
      .setIssuedAt()
      .setExpirationTime(expiration)
      .sign(key);
    await expect(verifyAccessToken(await token("skill-swap-web", "-1s"), secret)).rejects.toThrow();
    await expect(verifyAccessToken(await token("other-audience", "15m"), secret)).rejects.toThrow();
    await expect(verifyAccessToken(await token("skill-swap-web", "15m"), secret)).rejects.toThrow();
  });

  it("rejects weak signing secrets", async () => {
    await expect(createAccessToken("member-id", "family-id", "short")).rejects.toThrow();
  });
});
