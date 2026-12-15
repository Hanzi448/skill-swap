import { describe, expect, it } from "vitest";
import { reportInput } from "../../src/lib/validation/report";

const valid = { targetType: "POST", targetId: "c15bd67e-8241-49a5-b307-d234202e357c", reason: "SPAM", details: "  Unwanted promotion  " };

describe("report input", () => {
  it("accepts each documented target and reason, and trims details", () => {
    for (const targetType of ["MEMBER", "POST", "REVIEW", "APPEAL"]) {
      for (const reason of ["SPAM", "HARASSMENT", "FRAUD", "INAPPROPRIATE", "OTHER"]) {
        expect(reportInput.parse({ ...valid, targetType, reason }).details).toBe("Unwanted promotion");
      }
    }
  });

  it("rejects malformed targets, unsupported reasons, unsafe or oversized details and extra fields", () => {
    for (const input of [
      { ...valid, targetType: "OTHER" }, { ...valid, targetId: "not-a-uuid" },
      { ...valid, reason: "OTHER_REASON" }, { ...valid, details: "   " },
      { ...valid, details: "a".repeat(2001) }, { ...valid, details: "<script>" },
      { ...valid, reporterId: valid.targetId },
    ]) expect(reportInput.safeParse(input).success).toBe(false);
    expect(reportInput.safeParse({ ...valid, details: "a".repeat(2000) }).success).toBe(true);
  });
});
