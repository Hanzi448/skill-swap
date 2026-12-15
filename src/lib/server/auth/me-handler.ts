import "server-only";

import type { PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest } from "./authorization";
import { mediaUrl } from "../media/handler";

export function createMeHandler(db: PrismaClient, secret: string) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    try {
      const account = await authenticateRequest(db, request, secret);
      if (!account) return Response.json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }, { status: 401, headers });
      const member = await db.member.findUnique({ where: { id: account.id }, select: { avatarKey: true } });
      return Response.json({ data: { ...account, avatarUrl: mediaUrl(member?.avatarKey ?? null, process.env.CLOUDINARY_CLOUD_NAME) } }, { headers });
    } catch {
      return Response.json({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } }, { status: 500, headers });
    }
  };
}
