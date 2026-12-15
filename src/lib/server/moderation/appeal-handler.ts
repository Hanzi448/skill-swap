import "server-only";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { loginInput } from "../../validation/auth";
import { paginationInput } from "../../validation/marketplace";
import { loginForSuspensionAppeal } from "../auth/accounts";
import { authenticateAppeal, createAppealToken } from "../auth/appeal-token";
import { isAllowedMutationOrigin } from "../auth/origin";
import { consumeAuthRateLimit } from "../auth/rate-limit-policy";
import { lockMember } from "../auth/sessions";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string; secureCookies: boolean; clientIp: (request: Request) => string | null };
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string, extra?: HeadersInit) => NextResponse.json({ error: { code, message } }, { status, headers: { ...headers, ...Object.fromEntries(new Headers(extra)) } });
const appealInput = z.strictObject({ actionId: z.uuid(), details: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)) });

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 8192) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createSuspensionAppealHandler(route: "login" | "logout" | "appeals", deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      if (route === "login" && request.method === "POST") {
        const ip = deps.clientIp(request);
        if (!ip || !isIP(ip) || ip.includes("%")) return fail(503, "UNAVAILABLE", "Authentication is temporarily unavailable.");
        const input = await body(request);
        const record = input !== null && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
        const decision = await consumeAuthRateLimit(deps.db, { action: "login", ip, subject: record.email, secret: deps.secret });
        if (!decision.allowed) return decision.reason === "rate_limited" ? fail(429, "RATE_LIMITED", "Too many attempts. Try again later.", { "Retry-After": String(decision.retryAfterSeconds) }) : fail(400, "INVALID_INPUT", "Invalid request.");
        if (!loginInput.safeParse(input).success) return fail(400, "INVALID_INPUT", "Invalid request.");
        if (Buffer.byteLength(deps.secret, "utf8") < 32) throw new Error("Invalid JWT secret");
        const session = await loginForSuspensionAppeal(deps.db, input);
        if (!session) return fail(401, "UNAUTHENTICATED", "Invalid email or password.");
        const token = await createAppealToken(session.memberId, session.familyId, deps.secret);
        const response = NextResponse.json({ data: { message: "Appeal access granted." } }, { headers });
        response.cookies.set("ss_appeal", token, { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/api/v1/appeals", maxAge: 15 * 60 });
        return response;
      }
      const actor = await authenticateAppeal(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Appeal authentication is required.");
      if (route === "logout" && request.method === "POST") {
        await deps.db.authSession.updateMany({ where: { memberId: actor.memberId, familyId: actor.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
        const response = new NextResponse(null, { status: 204, headers });
        response.cookies.set("ss_appeal", "", { httpOnly: true, secure: deps.secureCookies, sameSite: "lax", path: "/api/v1/appeals", maxAge: 0 });
        return response;
      }
      if (route === "appeals" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return fail(400, "INVALID_INPUT", "Invalid request.");
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
        const { page, limit } = parsed.data, skip = (page - 1) * limit;
        const actionsWhere = { targetType: "MEMBER", targetId: actor.memberId, action: "MEMBER_SUSPENDED" }, appealsWhere = { reporterId: actor.memberId, appealActionId: { not: null } };
        const [actions, appeals, actionsTotal, appealsTotal] = await deps.db.$transaction([
          deps.db.auditLog.findMany({ where: actionsWhere, select: { id: true, reason: true, metadata: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit }),
          deps.db.report.findMany({ where: appealsWhere, select: { id: true, appealActionId: true, details: true, status: true, createdAt: true, resolvedAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit }),
          deps.db.auditLog.count({ where: actionsWhere }), deps.db.report.count({ where: appealsWhere }),
        ]);
        return NextResponse.json({ data: { actions, appeals }, meta: { page, limit, actionsTotal, appealsTotal } }, { headers });
      }
      if (route === "appeals" && request.method === "POST") {
        const parsed = appealInput.safeParse(await body(request));
        if (!parsed.success) return fail(400, "INVALID_INPUT", "Invalid request.");
        const report = await deps.db.$transaction(async (tx) => {
          await lockMember(tx, actor.memberId);
          const session = await tx.authSession.findFirst({ where: { memberId: actor.memberId, familyId: actor.familyId, revokedAt: null, expiresAt: { gt: new Date() }, member: { status: "SUSPENDED" } }, select: { id: true } });
          if (!session) return null;
          const action = await tx.auditLog.findFirst({ where: { id: parsed.data.actionId, targetId: actor.memberId, targetType: "MEMBER", action: "MEMBER_SUSPENDED" }, select: { id: true } });
          if (!action) return null;
          return tx.report.create({ data: { reporterId: actor.memberId, appealActionId: action.id, reason: "OTHER", details: parsed.data.details }, select: { id: true, status: true, createdAt: true } });
        });
        return report ? NextResponse.json({ data: report }, { status: 201, headers }) : fail(404, "NOT_FOUND", "The suspension action was not found.");
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
