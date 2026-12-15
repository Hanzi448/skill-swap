import "server-only";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { authenticateRequest, isAuthorized } from "../auth/authorization";

type Dependencies = { db: PrismaClient; secret: string };
type Route = "overview" | "members" | "audit" | "exchanges" | "categories" | "skills";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });

export function createModerationReadHandler(route: Route, deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "admin")) return fail(403, "FORBIDDEN", "Administrator access is required.");
      if (route === "overview") {
        if (new URL(request.url).search) return fail(400, "INVALID_INPUT", "Invalid request.");
        const [members, activeMembers, suspendedMembers, openReports, pendingSkills, openPosts] = await deps.db.$transaction([
          deps.db.member.count({ where: { status: { not: "DELETED" } } }), deps.db.member.count({ where: { status: "ACTIVE" } }),
          deps.db.member.count({ where: { status: "SUSPENDED" } }), deps.db.report.count({ where: { status: "OPEN" } }),
          deps.db.skill.count({ where: { status: "PENDING" } }), deps.db.servicePost.count({ where: { status: "OPEN", member: { status: "ACTIVE" }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }),
        ]);
        return Response.json({ data: { members, activeMembers, suspendedMembers, openReports, pendingSkills, openPosts } }, { headers });
      }
      const params = new URL(request.url).searchParams;
      if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return fail(400, "INVALID_INPUT", "Invalid request.");
      const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
      if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
      const { page, limit } = parsed.data, skip = (page - 1) * limit;
      if (route === "members") {
        const where = { status: { not: "DELETED" as const } };
        const [data, total] = await deps.db.$transaction([deps.db.member.findMany({ where, select: { id: true, name: true, role: true, status: true, verifiedAt: true, suspendedUntil: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit }), deps.db.member.count({ where })]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      if (route === "audit") {
        const [data, total] = await deps.db.$transaction([deps.db.auditLog.findMany({ select: { id: true, actor: { select: { id: true, name: true } }, action: true, targetType: true, targetId: true, reason: true, metadata: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit }), deps.db.auditLog.count()]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      if (route === "exchanges") {
        const where = { status: { in: ["PENDING" as const, "ACCEPTED" as const] } };
        const [data, total] = await deps.db.$transaction([deps.db.proposal.findMany({ where, select: { id: true, status: true, memberA: { select: { id: true, name: true, status: true } }, memberB: { select: { id: true, name: true, status: true } }, currentRevision: { select: { scope: true, durationMinutes: true, mode: true, author: { select: { id: true, name: true } }, offeredSkill: { select: { name: true } }, requestedSkill: { select: { name: true } } } }, session: { select: { id: true, status: true, startAt: true } }, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit }), deps.db.proposal.count({ where })]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      if (route === "categories") {
        const [data, total] = await deps.db.$transaction([deps.db.skillCategory.findMany({ select: { id: true, name: true, active: true }, orderBy: [{ name: "asc" }, { id: "asc" }], skip, take: limit }), deps.db.skillCategory.count()]);
        return Response.json({ data, meta: { page, limit, total } }, { headers });
      }
      const where = { status: "PENDING" as const };
      const [data, total] = await deps.db.$transaction([deps.db.skill.findMany({ where, select: { id: true, name: true, category: { select: { id: true, name: true } }, requestedBy: { select: { id: true, name: true } }, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip, take: limit }), deps.db.skill.count({ where })]);
      return Response.json({ data, meta: { page, limit, total } }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
