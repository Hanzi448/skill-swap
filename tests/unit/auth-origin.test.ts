import { describe, expect, it } from "vitest";
import { isAllowedMutationOrigin } from "../../src/lib/server/auth/origin";

describe("authentication mutation origin", () => {
  it("accepts only the configured origin including protocol and port", () => {
    expect(isAllowedMutationOrigin("https://skills.example", "https://skills.example/app")).toBe(true);
    expect(isAllowedMutationOrigin("http://localhost:3000", "http://localhost:3000")).toBe(true);
    expect(isAllowedMutationOrigin("https://skills.example.evil.test", "https://skills.example")).toBe(false);
    expect(isAllowedMutationOrigin("http://skills.example", "https://skills.example")).toBe(false);
    expect(isAllowedMutationOrigin("http://localhost:3001", "http://localhost:3000")).toBe(false);
  });

  it("rejects missing, malformed, opaque or non-serialized origins", () => {
    for (const origin of [null, "null", "invalid", "https://skills.example/path", "https://skills.example/"]) {
      expect(isAllowedMutationOrigin(origin, "https://skills.example")).toBe(false);
    }
    expect(() => isAllowedMutationOrigin("https://skills.example", "file:///test")).toThrow();
  });
});
