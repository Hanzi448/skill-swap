import "server-only";

import type { PrismaClient } from "../../../generated/prisma/client";
import { createSecurityJobHandler } from "../email/job-handler";
import { processMediaCleanup } from "./cleanup";

export function createMediaCleanupJobHandler(deps: { db: PrismaClient; cronSecret?: string; provider: { destroy(publicId: string): Promise<boolean> } | null }) {
  return createSecurityJobHandler({
    cronSecret: deps.cronSecret,
    ready: () => deps.provider !== null,
    runBatch: async () => {
      if (!deps.provider) throw new Error("Media cleanup is not configured");
      return processMediaCleanup(deps.db, deps.provider, 2);
    },
  });
}
