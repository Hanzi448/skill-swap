import "server-only";

import type { Prisma, PrismaClient } from "../../../generated/prisma/client";

const leaseMs = 120_000;
export const stagedGraceMs = 15 * 60_000;
type Destroyer = { destroy(publicId: string): Promise<boolean> };

/** Queue cleanup within the transaction that detaches an asset. */
export async function queueMediaDeletion(tx: Prisma.TransactionClient, publicId: string | null, memberId: string, now = new Date()) {
  if (!publicId) return;
  const updated = await tx.mediaAsset.updateMany({ where: { publicId, memberId, status: "ACTIVE" }, data: { status: "DELETE_PENDING", cleanupAt: now, leaseUntil: null } });
  if (updated.count !== 1) throw new Error("Media ownership record missing");
}

/** Process a bounded batch. A failed request remains queued with backoff. */
export async function processMediaCleanup(db: PrismaClient, provider: Destroyer, limit: number, now?: Date, memberId?: string) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new Error("Invalid batch size");
  const summary = { processed: 0, deleted: 0, retrying: 0, lostLease: 0 };
  for (let index = 0; index < limit; index++) {
    const current = now ?? new Date(), leaseUntil = new Date(current.getTime() + leaseMs);
    const asset = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ publicId: string }[]>`SELECT "publicId" FROM "MediaAsset"
        WHERE ((status IN ('STAGED', 'DELETE_PENDING') AND "cleanupAt" <= ${current}) OR (status = 'DELETING' AND "leaseUntil" <= ${current}))
          AND (${memberId ?? null}::text IS NULL OR "memberId" = ${memberId ?? null})
        ORDER BY "cleanupAt", "publicId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!rows.length) return null;
      return tx.mediaAsset.update({ where: { publicId: rows[0].publicId }, data: { status: "DELETING", leaseUntil, attempts: { increment: 1 } } });
    });
    if (!asset) break;
    summary.processed++;
    const deleted = await provider.destroy(asset.publicId).catch(() => false);
    const where = { publicId: asset.publicId, status: "DELETING" as const, leaseUntil };
    if (deleted) {
      const result = await db.mediaAsset.deleteMany({ where });
      if (result.count) summary.deleted++; else summary.lostLease++;
    } else {
      const delay = Math.min(24 * 60 * 60_000, 60_000 * 2 ** Math.min(asset.attempts - 1, 10));
      const result = await db.mediaAsset.updateMany({ where, data: { status: "DELETE_PENDING", leaseUntil: null, cleanupAt: new Date(current.getTime() + delay) } });
      if (result.count) summary.retrying++; else summary.lostLease++;
    }
  }
  return summary;
}
