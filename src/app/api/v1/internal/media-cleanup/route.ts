import { db } from "@/lib/server/db";
import { cloudinaryConfig, createCloudinaryClient } from "@/lib/server/media/cloudinary";
import { createMediaCleanupJobHandler } from "@/lib/server/media/job-handler";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const config = cloudinaryConfig(process.env);
  return createMediaCleanupJobHandler({
    db,
    cronSecret: process.env.CRON_SECRET,
    provider: config ? createCloudinaryClient(config) : null,
  })(request);
}
