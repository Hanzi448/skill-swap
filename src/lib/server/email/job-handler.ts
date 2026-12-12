import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

type Summary = { processed: number; sent: number; failed: number; retrying: number; lostLease: number };
type Dependencies = { cronSecret: string | undefined; ready: () => boolean; runBatch: () => Promise<Summary> };

function response(status: number, value: unknown) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

/** Only the configured bearer secret authorizes processing; user cookies are ignored. */
export function createSecurityJobHandler(deps: Dependencies) {
  return async function handle(request: Request): Promise<Response> {
    if (!deps.cronSecret || Buffer.byteLength(deps.cronSecret, "utf8") < 32) return response(503, { error: { code: "UNAVAILABLE", message: "Job is not configured." } });
    const expected = createHash("sha256").update(`Bearer ${deps.cronSecret}`).digest();
    const actual = createHash("sha256").update(request.headers.get("authorization") ?? "").digest();
    if (!timingSafeEqual(expected, actual)) return response(401, { error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
    if (!deps.ready()) return response(503, { error: { code: "UNAVAILABLE", message: "Job is not configured." } });
    try {
      return response(200, { data: await deps.runBatch() });
    } catch {
      return response(500, { error: { code: "INTERNAL_ERROR", message: "The job could not be completed." } });
    }
  };
}
