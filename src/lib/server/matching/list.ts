import "server-only";

import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { MatchScorer } from "../../../features/matching/scoring";
import { paginationInput } from "../../validation/marketplace";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { scoringProfile, selectProfile } from "./detail";

const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const filters = paginationInput.extend({ mode: z.enum(["REMOTE", "ONSITE"]).optional(), location: z.string().trim().min(1).max(255).optional() }).strict();

export function createMatchListHandler(db: PrismaClient, secret: string) {
  return async (request: Request) => {
    try {
      const actor = await authenticateRequest(db, request, secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      const params = new URL(request.url).searchParams;
      if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) return fail(400, "INVALID_INPUT", "Invalid request.");
      const parsed = filters.safeParse(Object.fromEntries(params));
      if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const { page, limit, mode, location } = parsed.data;
      const viewer = await db.member.findFirst({ where: { id: actor.id, status: "ACTIVE" }, select: selectProfile });
      if (!viewer) return fail(404, "NOT_FOUND", "The member was not found.");
      const where: Prisma.MemberWhereInput = {
        status: "ACTIVE", id: { not: actor.id },
        ...(mode === "REMOTE" ? { remoteOk: true } : mode === "ONSITE" ? { onsiteOk: true } : {}),
        ...(location && { location: { contains: location, mode: "insensitive" } }),
      };
      const scorer = new MatchScorer(), viewerProfile = scoringProfile(viewer);
      const matches: { member: { id: string; name: string; location: string | null; remoteOk: boolean; onsiteOk: boolean }; score: number }[] = [];
      let cursor: string | undefined;
      // Read in bounded batches, then rank all candidates before paginating.
      for (;;) {
        const batch = await db.member.findMany({ where, select: { ...selectProfile, location: true, remoteOk: true, onsiteOk: true }, orderBy: { id: "asc" }, take: 100, ...(cursor && { cursor: { id: cursor }, skip: 1 }) });
        for (const member of batch) {
          const { score } = scorer.score(viewerProfile, scoringProfile(member));
          matches.push({ member: { id: member.id, name: member.name, location: member.location, remoteOk: member.remoteOk, onsiteOk: member.onsiteOk }, score });
        }
        if (batch.length < 100) break;
        cursor = batch[batch.length - 1].id;
      }
      matches.sort((a, b) => b.score - a.score || (a.member.id < b.member.id ? -1 : a.member.id > b.member.id ? 1 : 0));
      return Response.json({ data: matches.slice((page - 1) * limit, page * limit), meta: { page, limit, total: matches.length } }, { headers });
    } catch {
      return fail(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
