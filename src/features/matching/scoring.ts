export type MatchSkill = {
  id: string;
  name: string;
  kind: "OFFERED" | "WANTED";
  proficiency: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
};

export type WeeklySlot = { weekday: number; startMinute: number; endMinute: number };
export type MatchProfile = { timezone: string; skills: MatchSkill[]; availability: WeeklySlot[] };

const MINUTES_PER_WEEK = 7 * 24 * 60;
const weekdays: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** One instance shares timezone conversions across every candidate in a request. */
export class MatchScorer {
  readonly horizonStart: Date;
  private readonly localMinutes = new Map<string, Uint16Array>();

  constructor(now = new Date()) {
    this.horizonStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private schedule(profile: MatchProfile) {
    const occupied = new Uint8Array(MINUTES_PER_WEEK);
    if (!profile.availability.length) return occupied;
    let local = this.localMinutes.get(profile.timezone);
    if (!local) {
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: profile.timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
      local = new Uint16Array(MINUTES_PER_WEEK);
      for (let i = 0; i < MINUTES_PER_WEEK; i++) {
        const parts = formatter.formatToParts(this.horizonStart.getTime() + i * 60_000);
        const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
        local[i] = weekdays[get("weekday")] * 1440 + Number(get("hour")) * 60 + Number(get("minute"));
      }
      this.localMinutes.set(profile.timezone, local);
    }
    const weekly = new Uint8Array(MINUTES_PER_WEEK);
    for (const slot of profile.availability) weekly.fill(1, slot.weekday * 1440 + slot.startMinute, slot.weekday * 1440 + slot.endMinute);
    for (let i = 0; i < MINUTES_PER_WEEK; i++) occupied[i] = weekly[local[i]];
    return occupied;
  }

  score(viewer: MatchProfile, candidate: MatchProfile) {
    const direction = (wanted: MatchSkill[], offered: MatchSkill[]) => {
      const wants = wanted.filter((skill) => skill.kind === "WANTED");
      const offers = new Map(offered.filter((skill) => skill.kind === "OFFERED").map((skill) => [skill.id, skill]));
      const shared = wants.flatMap((skill) => {
        const offer = offers.get(skill.id);
        return offer ? [{ id: skill.id, name: skill.name, wantedProficiency: skill.proficiency, offeredProficiency: offer.proficiency }] : [];
      });
      return { wantedCount: wants.length, shared, coverage: wants.length ? shared.length / wants.length : 0 };
    };
    const viewerWants = direction(viewer.skills, candidate.skills);
    const candidateWants = direction(candidate.skills, viewer.skills);
    const skillScore = 100 * (viewerWants.coverage + candidateWants.coverage) / 2;
    const a = this.schedule(viewer), b = this.schedule(candidate);
    let sharedMinutes = 0, unionMinutes = 0, start = -1;
    const sharedSlots: { start: string; end: string }[] = [];
    for (let i = 0; i <= MINUTES_PER_WEEK; i++) {
      const both = i < MINUTES_PER_WEEK && !!a[i] && !!b[i];
      if (i < MINUTES_PER_WEEK && (a[i] || b[i])) unionMinutes++;
      if (both) { sharedMinutes++; if (start < 0) start = i; }
      else if (start >= 0) {
        sharedSlots.push({ start: new Date(this.horizonStart.getTime() + start * 60_000).toISOString(), end: new Date(this.horizonStart.getTime() + i * 60_000).toISOString() });
        start = -1;
      }
    }
    const availabilityScore = unionMinutes ? 100 * sharedMinutes / unionMinutes : 0;
    return {
      score: Math.round(0.7 * skillScore + 0.3 * availabilityScore),
      skill: { score: skillScore, weight: 0.7, viewerWants, candidateWants },
      availability: { score: availabilityScore, weight: 0.3, sharedMinutes, unionMinutes, sharedSlots, horizonStart: this.horizonStart.toISOString(), horizonEnd: new Date(this.horizonStart.getTime() + MINUTES_PER_WEEK * 60_000).toISOString() },
    };
  }
}
