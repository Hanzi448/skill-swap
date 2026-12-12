import { describe, expect, it } from "vitest";
import { emailInput, loginInput, registerInput, resetPasswordInput, verifyInput } from "../../src/lib/validation/auth";

describe("authentication input validation", () => {
  it("normalizes registration details and refuses unexpected fields", () => {
    expect(registerInput.parse({ name: "  Ada  ", email: "  A@EXAMPLE.COM ", password: "password1" }))
      .toEqual({ name: "Ada", email: "a@example.com", password: "password1" });
    expect(registerInput.safeParse({ name: "Ada", email: "a@example.com", password: "password1", role: "ADMIN" }).success).toBe(false);
    expect(registerInput.safeParse({ name: "<b>Ada</b>", email: "a@example.com", password: "password1" }).success).toBe(false);
  });

  it("checks email and password lengths in UTF-8", () => {
    expect(emailInput.safeParse({ email: "invalid" }).success).toBe(false);
    expect(loginInput.safeParse({ email: "a@example.com", password: "a".repeat(73) }).success).toBe(false);
    expect(loginInput.safeParse({ email: "a@example.com", password: "é".repeat(36) }).success).toBe(true);
  });

  it("requires an opaque token for verification and reset", () => {
    const token = "a".repeat(43);
    expect(verifyInput.safeParse({ token }).success).toBe(true);
    expect(verifyInput.safeParse({ token: "too-short" }).success).toBe(false);
    expect(resetPasswordInput.safeParse({ token, newPassword: "1234567" }).success).toBe(false);
    expect(resetPasswordInput.safeParse({ token, newPassword: "long-enough" }).success).toBe(true);
  });
});
