import "server-only";

import type { PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest } from "./authorization";

export function createMeHandler(db: PrismaClient, secret: string) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    try {
      const account = await authenticateRequest(db, request, secret);
      if (!account) return Response.json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }, { status: 401, headers });
      return Response.json({ data: account }, { headers });
    } catch {
      return Response.json({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } }, { status: 500, headers });
    }
  };
}
