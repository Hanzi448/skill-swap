import "server-only";

import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { MatchScorer } from "../../../features/matching/scoring";
import { authenticateRequest, isAuthorized } from "../auth/authorization";

const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });

export const selectProfile = {
  id: true, name: true, timezone: true,
  skills: {
    where: { skill: { status: "APPROVED", category: { active: true } } },
    select: { kind: true, proficiency: true, skill: { select: { id: true, name: true } } },
    orderBy: { skillId: "asc" },
  },
  availability: { select: { weekday: true, startMinute: true, endMinute: true } },
} satisfies Prisma.MemberSelect;

type Profile = Prisma.MemberGetPayload<{ select: typeof selectProfile }>;
export function scoringProfile(member: Profile) {
  return { timezone: member.timezone, skills: member.skills.map(({ skill, kind, proficiency }) => ({ ...skill, kind, proficiency })), availability: member.availability };
}

export function createMatchDetailHandler(db: PrismaClient, secret: string) {
  return async (request: Request, memberId: string) => {
    try {
      const actor = await authenticateRequest(db, request, secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      if (!z.uuid().safeParse(memberId).success || memberId === actor.id) return fail(404, "NOT_FOUND", "The member was not found.");
      if (new URL(request.url).search) return fail(400, "INVALID_INPUT", "Invalid request.");
      const [viewer, candidate] = await Promise.all([
        db.member.findFirst({ where: { id: actor.id, status: "ACTIVE" }, select: selectProfile }),
        db.member.findFirst({ where: { id: memberId, status: "ACTIVE" }, select: selectProfile }),
      ]);
      if (!viewer || !candidate) return fail(404, "NOT_FOUND", "The member was not found.");
      const breakdown = new MatchScorer().score(scoringProfile(viewer), scoringProfile(candidate));
      return Response.json({ data: { member: { id: candidate.id, name: candidate.name }, ...breakdown } }, { headers });
    } catch {
      return fail(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
