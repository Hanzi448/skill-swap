import { describe, expect, it } from "vitest";
import { createOpaqueToken, hashOpaqueToken, hashPassword, isValidPassword, normalizeEmail, verifyPassword } from "../../src/lib/server/auth/credentials";

describe("authentication credential primitives", () => {
  it("normalizes email addresses for consistent account lookup", () => {
    expect(normalizeEmail("  Member@Example.COM ")).toBe("member@example.com");
  });

  it("enforces minimum length and bcrypt's UTF-8 byte limit", () => {
    expect(isValidPassword("1234567")).toBe(false);
    expect(isValidPassword("12345678")).toBe(true);
    expect(isValidPassword("a".repeat(72))).toBe(true);
    expect(isValidPassword("a".repeat(73))).toBe(false);
    expect(isValidPassword("😀".repeat(4))).toBe(false);
    expect(isValidPassword("é".repeat(36))).toBe(true);
    expect(isValidPassword("é".repeat(37))).toBe(false);
  });

  it("creates distinct opaque tokens and deterministic non-plaintext digests", () => {
    const first = createOpaqueToken();
    const second = createOpaqueToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
    expect(hashOpaqueToken(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashOpaqueToken(first)).not.toBe(first);
    expect(hashOpaqueToken(first)).toBe(hashOpaqueToken(first));
    expect(hashOpaqueToken(first)).not.toBe(hashOpaqueToken(second));
  });

  it("hashes valid passwords with bcrypt cost 12 and checks credentials", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^\$2[ab]\$12\$/);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("incorrect password", hash)).toBe(false);
    expect(await verifyPassword("a".repeat(73), hash)).toBe(false);
    await expect(hashPassword("a".repeat(73))).rejects.toThrow("Invalid password length");
  });
});
