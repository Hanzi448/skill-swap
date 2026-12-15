import { describe, expect, it } from "vitest";
import { canAct, effectiveStatus } from "../../src/features/proposals/rules";
import { proposalAction, proposalCreate } from "../../src/lib/validation/proposal";

describe("proposal rules", () => {
  const base = { status: "PENDING" as const, actorId: "a", authorId: "a", isParticipant: true, sessionCompleted: false };
  it("permits only the current author to withdraw and the other participant to respond", () => {
    expect(canAct({ ...base, action: "WITHDRAW" })).toBe(true);
    expect(canAct({ ...base, action: "ACCEPT" })).toBe(false);
    expect(canAct({ ...base, actorId: "b", action: "COUNTER" })).toBe(true);
    expect(canAct({ ...base, actorId: "b", action: "WITHDRAW" })).toBe(false);
    expect(canAct({ ...base, actorId: "b", isParticipant: false, action: "REJECT" })).toBe(false);
  });
  it("expires at the root deadline and never reopens a terminal state", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(effectiveStatus("PENDING", now, now)).toBe("EXPIRED");
    expect(effectiveStatus("ACCEPTED", now, now)).toBe("ACCEPTED");
    expect(canAct({ ...base, status: "EXPIRED", action: "ACCEPT" })).toBe(false);
    expect(canAct({ ...base, status: "ACCEPTED", action: "CANCEL" })).toBe(true);
    expect(canAct({ ...base, status: "ACCEPTED", sessionCompleted: true, action: "CANCEL" })).toBe(false);
  });
  it("rejects malformed terms, unknown fields and missing counter terms", () => {
    expect(proposalCreate.safeParse({}).success).toBe(false);
    expect(proposalAction.safeParse({ action: "COUNTER", expectedRevisionId: "00000000-0000-4000-8000-000000000000" }).success).toBe(false);
    expect(proposalAction.safeParse({ action: "ACCEPT", expectedRevisionId: "00000000-0000-4000-8000-000000000000", extra: true }).success).toBe(false);
  });
});
