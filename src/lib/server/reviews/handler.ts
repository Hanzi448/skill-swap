import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { reviewCreate, reviewPatch } from "../../validation/review";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { editReview, ownReview, publicReviews, ReviewError, submitReview } from "./service";

type Dependencies = { db: PrismaClient; secret: string; appUrl: string };
type Route = "session" | "edit" | "public";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const invalid = () => fail(400, "INVALID_INPUT", "Invalid request.");
async function readBody(request: Request): Promise<unknown> {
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

export function createReviewHandler(route: Route, deps: Dependencies) {
  return async (request: Request, id: string): Promise<Response> => {
    try {
      if (!z.uuid().safeParse(id).success) throw new ReviewError("NOT_FOUND");
      if (route === "public" && request.method === "GET") {
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => !["page", "limit"].includes(key) || params.getAll(key).length !== 1)) return invalid();
        const parsed = paginationInput.strict().safeParse(Object.fromEntries(params));
        if (!parsed.success) return invalid();
        return Response.json(await publicReviews(deps.db, id, parsed.data.page, parsed.data.limit), { headers });
      }
      if (request.method !== "GET" && !isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (!isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      if (route === "session" && request.method === "GET") return Response.json({ data: await ownReview(deps.db, actor.id, id) }, { headers });
      if (route === "session" && request.method === "POST") {
        const parsed = reviewCreate.safeParse(await readBody(request));
        return parsed.success ? Response.json({ data: await submitReview(deps.db, actor.id, id, parsed.data) }, { status: 201, headers }) : invalid();
      }
      if (route === "edit" && request.method === "PATCH") {
        const parsed = reviewPatch.safeParse(await readBody(request));
        return parsed.success ? Response.json({ data: await editReview(deps.db, actor.id, id, parsed.data) }, { headers }) : invalid();
      }
      return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    } catch (error) {
      if (error instanceof ReviewError) return error.kind === "NOT_FOUND" ? fail(404, "NOT_FOUND", "The review or session was not found.") : fail(409, "CONFLICT", "The review is no longer available for this action.");
      return fail(500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  };
}
