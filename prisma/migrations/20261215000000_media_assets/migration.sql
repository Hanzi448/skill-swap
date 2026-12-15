CREATE TYPE "MediaAssetStatus" AS ENUM ('STAGED', 'ACTIVE', 'DELETE_PENDING', 'DELETING');

CREATE TABLE "MediaAsset" (
    "publicId" VARCHAR(128) NOT NULL,
    "memberId" CHAR(36) NOT NULL,
    "status" "MediaAssetStatus" NOT NULL DEFAULT 'STAGED',
    "cleanupAt" TIMESTAMPTZ(3) NOT NULL,
    "leaseUntil" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("publicId"),
    CONSTRAINT "MediaAsset_attempts_nonnegative" CHECK ("attempts" >= 0)
);

CREATE INDEX "MediaAsset_status_cleanupAt_idx" ON "MediaAsset"("status", "cleanupAt");
CREATE INDEX "MediaAsset_memberId_idx" ON "MediaAsset"("memberId");
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
