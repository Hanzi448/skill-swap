import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { authenticateRequest, isAuthorized } from "../auth/authorization";
import { isAllowedMutationOrigin } from "../auth/origin";
import { lockMember } from "../auth/sessions";
import { consumeRateLimit } from "../auth/rate-limit";
import { imageType, MAX_IMAGE_BYTES } from "./cloudinary";
import { queueMediaDeletion, stagedGraceMs } from "./cleanup";

type Kind = "avatar" | "portfolio" | "post";
type Provider = { upload(bytes: Uint8Array, publicId: string): Promise<{ ok: boolean }> };
type Deps = { db: PrismaClient; secret: string; appUrl: string; provider: Provider | null; cloudName: string | null };
type Tx = Prisma.TransactionClient;
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });

export function mediaUrl(publicId: string | null, cloudName: string | undefined | null) {
  if (!publicId || !/^skill-swap\/[0-9a-f-]{36}$/.test(publicId) || !cloudName || !/^[a-zA-Z0-9_-]+$/.test(cloudName)) return null;
  return `https://res.cloudinary.com/${cloudName}/image/upload/${publicId}`;
}

async function readImage(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_IMAGE_BYTES) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return imageType(bytes) ? bytes : null;
  } catch { return null; } finally { reader.releaseLock(); }
}

async function target(tx: Tx, kind: Kind, id: string | undefined, memberId: string, allowClosed = false) {
  if (kind === "avatar") {
    const member = await tx.member.findFirst({ where: { id: memberId, status: "ACTIVE" }, select: { avatarKey: true } });
    return member ? { key: member.avatarKey } : null;
  }
  if (!id || !z.uuid().safeParse(id).success) return null;
  if (kind === "portfolio") {
    const item = await tx.portfolioItem.findFirst({ where: { id, memberId, member: { status: "ACTIVE" } }, select: { imageKey: true } });
    return item ? { key: item.imageKey } : null;
  }
  const post = await tx.servicePost.findFirst({ where: { id, memberId, status: allowClosed ? { in: ["OPEN", "CLOSED"] } : "OPEN", member: { status: "ACTIVE" } }, select: { imageKey: true } });
  return post ? { key: post.imageKey } : null;
}

async function setTarget(tx: Tx, kind: Kind, id: string | undefined, memberId: string, key: string | null) {
  if (kind === "avatar") {
    const result = await tx.member.updateMany({ where: { id: memberId, status: "ACTIVE" }, data: { avatarKey: key } });
    if (!result.count) throw new Error("Member changed");
    return;
  }
  if (!id) throw new Error("Missing target");
  const result = kind === "portfolio"
    ? await tx.portfolioItem.updateMany({ where: { id, memberId }, data: { imageKey: key } })
    : await tx.servicePost.updateMany({ where: { id, memberId, status: key === null ? { in: ["OPEN", "CLOSED"] } : "OPEN" }, data: { imageKey: key } });
  if (!result.count) throw new Error("Target changed");
}

export function createMediaHandler(kind: Kind, deps: Deps) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      if (!isAllowedMutationOrigin(request.headers.get("origin"), deps.appUrl)) return fail(403, "FORBIDDEN", "Request origin is not allowed.");
      const actor = await authenticateRequest(deps.db, request, deps.secret);
      if (!actor) return fail(401, "UNAUTHENTICATED", "Authentication is required.");
      if (kind === "post" && !isAuthorized(actor, "verified")) return fail(403, "FORBIDDEN", "Email verification is required.");
      if (!deps.provider || !deps.cloudName) return fail(503, "MEDIA_UNAVAILABLE", "Image uploads are not configured.");
      if (request.method !== "PUT" && request.method !== "DELETE") return fail(405, "METHOD_NOT_ALLOWED", "Method not allowed.");

      if (request.method === "DELETE") {
        const removed = await deps.db.$transaction(async (tx) => {
          await lockMember(tx, actor.id);
          const existing = await target(tx, kind, id, actor.id, true);
          if (!existing) return false;
          await queueMediaDeletion(tx, existing.key, actor.id);
          await setTarget(tx, kind, id, actor.id, null);
          return true;
        });
        return removed ? Response.json({ data: { imageUrl: null } }, { headers }) : fail(404, "NOT_FOUND", "The item was not found.");
      }

      const quota = await consumeRateLimit(deps.db, { scope: "media-upload", subject: actor.id, limit: 20, windowMs: 60 * 60_000, secret: deps.secret });
      if (!quota.allowed) return fail(429, "RATE_LIMITED", "Too many image uploads. Please try again later.");
      const bytes = await readImage(request);
      if (!bytes) return fail(400, "INVALID_IMAGE", "Choose a JPEG, PNG or WebP image under 2 MB.");
      const publicId = `skill-swap/${randomUUID()}`, cleanupAt = new Date(Date.now() + stagedGraceMs);
      const reserved = await deps.db.$transaction(async (tx) => {
        await lockMember(tx, actor.id);
        if (!(await target(tx, kind, id, actor.id))) return false;
        await tx.mediaAsset.create({ data: { publicId, memberId: actor.id, cleanupAt } });
        return true;
      });
      if (!reserved) return fail(404, "NOT_FOUND", "The item was not found.");
      const uploaded = await deps.provider.upload(bytes, publicId);
      if (!uploaded.ok) return fail(503, "MEDIA_UNAVAILABLE", "Image upload failed. Please try again.");
      const attached = await deps.db.$transaction(async (tx) => {
        await lockMember(tx, actor.id);
        const existing = await target(tx, kind, id, actor.id);
        if (!existing) return false;
        const staged = await tx.mediaAsset.updateMany({ where: { publicId, memberId: actor.id, status: "STAGED", cleanupAt: { gt: new Date() } }, data: { status: "ACTIVE" } });
        if (!staged.count) return false;
        await queueMediaDeletion(tx, existing.key, actor.id);
        await setTarget(tx, kind, id, actor.id, publicId);
        return true;
      });
      if (!attached) return fail(409, "CONFLICT", "The item changed. Reload and try again.");
      return Response.json({ data: { imageUrl: mediaUrl(publicId, deps.cloudName) } }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The image could not be updated."); }
  };
}
