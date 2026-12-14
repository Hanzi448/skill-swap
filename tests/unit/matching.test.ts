import { describe, expect, it } from "vitest";
import { MatchScorer, type MatchProfile, type MatchSkill } from "../../src/features/matching/scoring";

const skill = (id: string, kind: MatchSkill["kind"]): MatchSkill => ({ id, name: id, kind, proficiency: "BEGINNER" });
const profile = (skills: MatchSkill[], availability: MatchProfile["availability"] = [], timezone = "UTC"): MatchProfile => ({ skills, availability, timezone });

describe("reciprocal matching", () => {
  it("applies the documented 70/30 weighting to both directions and availability", () => {
    const a = profile([skill("a", "OFFERED"), skill("b", "WANTED")], [{ weekday: 0, startMinute: 600, endMinute: 660 }]);
    const b = profile([skill("b", "OFFERED"), skill("a", "WANTED")], [{ weekday: 0, startMinute: 600, endMinute: 720 }]);
    const result = new MatchScorer(new Date("2026-12-14T18:00:00Z")).score(a, b);
    expect(result.score).toBe(85);
    expect(result.skill.score).toBe(100);
    expect(result.availability).toMatchObject({ score: 50, sharedMinutes: 60, unionMinutes: 120, sharedSlots: [{ start: "2026-12-14T10:00:00.000Z", end: "2026-12-14T11:00:00.000Z" }] });
  });

  it("handles empty and asymmetric interests without dividing by zero", () => {
    const a = profile([skill("x", "WANTED"), skill("y", "WANTED")]);
    const b = profile([skill("x", "OFFERED")]);
    const result = new MatchScorer(new Date("2026-12-14T00:00:00Z")).score(a, b);
    expect(result.skill.viewerWants.coverage).toBe(0.5);
    expect(result.skill.candidateWants.coverage).toBe(0);
    expect(result.skill.score).toBe(25);
    expect(result.availability.score).toBe(0);
    expect(result.score).toBe(18);
  });

  it("normalizes overlapping slots and counts both instances of a repeated DST hour", () => {
    const a = profile([], [{ weekday: 6, startMinute: 60, endMinute: 120 }, { weekday: 6, startMinute: 90, endMinute: 120 }], "America/New_York");
    const b = profile([], [{ weekday: 6, startMinute: 300, endMinute: 420 }]);
    const result = new MatchScorer(new Date("2026-11-01T12:00:00Z")).score(a, b);
    expect(result.availability).toMatchObject({ sharedMinutes: 120, unionMinutes: 120, score: 100, sharedSlots: [{ start: "2026-11-01T05:00:00.000Z", end: "2026-11-01T07:00:00.000Z" }] });
  });
});
