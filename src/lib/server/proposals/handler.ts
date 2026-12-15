import "server-only";

import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { effectiveStatus } from "../../../features/proposals/rules";
import { paginationInput } from "../../validation/marketplace";
import { proposalAction, proposalCreate } from "../../validation/proposal";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { actOnProposal, createProposal, proposalSelect, ProposalError } from "./service";

type Deps = { db: PrismaClient; secret: string; appUrl: string };
type Route = "collection" | "detail" | "actions";
const headers = { "Cache-Control": "no-store" };
const failure = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => failure(400, "INVALID_INPUT", "Invalid request.");
const missing = () => failure(404, "NOT_FOUND", "The proposal was not found.");
const success = (data: unknown, status = 200) => Response.json({ data }, { status, headers });

async function body(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, value = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 32_768) { await reader.cancel(); return null; }
      value += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createProposalHandler(route: Route, deps: Deps) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return failure(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return failure(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return failure(403, "FORBIDDEN", "Email verification is required.");
      if (route === "collection" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        const { page, limit } = parsed.data, where = { OR: [{ memberAId: actor.id }, { memberBId: actor.id }] };
        const [items, total] = await deps.db.$transaction([
          deps.db.proposal.findMany({ where, select: proposalSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
          deps.db.proposal.count({ where }),
        ]);
        const now = new Date();
        return Response.json({ data: items.map((item) => ({ ...item, status: effectiveStatus(item.status, item.expiresAt, now) })), meta: { page, limit, total } }, { headers });
      }
      if (route === "collection" && request.method === "POST") {
        const parsed = proposalCreate.safeParse(await body(request));
        return parsed.success ? success(await createProposal(deps.db, actor.id, parsed.data), 201) : invalid();
      }
      if (!id || !z.uuid().safeParse(id).success) return missing();
      if (route === "detail" && request.method === "GET") {
        const item = await deps.db.proposal.findFirst({ where: { id, OR: [{ memberAId: actor.id }, { memberBId: actor.id }] }, select: proposalSelect });
        return item ? success({ ...item, status: effectiveStatus(item.status, item.expiresAt, new Date()) }) : missing();
      }
      if (route === "actions" && request.method === "POST") {
        const parsed = proposalAction.safeParse(await body(request));
        return parsed.success ? success(await actOnProposal(deps.db, actor.id, id, parsed.data)) : invalid();
      }
      return failure(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch (error) {
      if (error instanceof ProposalError) {
        if (error.kind === "NOT_FOUND") return missing();
        if (error.kind === "INCOMPLETE") return failure(403, "PROFILE_INCOMPLETE", "Complete your profile, skills, availability, and delivery preferences before proposing.");
        return failure(409, "CONFLICT", "The proposal is no longer available for this action. Reload and try again.");
      }
      return failure(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
