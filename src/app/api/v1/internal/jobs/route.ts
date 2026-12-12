import { db } from "@/lib/server/db";
import { createSecurityJobHandler } from "@/lib/server/email/job-handler";
import { createResendTransport } from "@/lib/server/email/resend";
import { processSecurityEmailBatch } from "@/lib/server/email/security-outbox";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { CRON_SECRET, JWT_SECRET, APP_URL, RESEND_API_KEY, EMAIL_FROM } = process.env;
  return createSecurityJobHandler({
    cronSecret: CRON_SECRET,
    ready: () => Boolean(JWT_SECRET && Buffer.byteLength(JWT_SECRET, "utf8") >= 32 && APP_URL && RESEND_API_KEY && EMAIL_FROM),
    runBatch: () => {
      if (!JWT_SECRET || !APP_URL || !RESEND_API_KEY || !EMAIL_FROM) throw new Error("Job is not configured");
      return processSecurityEmailBatch(db, {
        secret: JWT_SECRET, appUrl: APP_URL, transport: createResendTransport(RESEND_API_KEY, EMAIL_FROM), limit: 5,
      });
    },
  })(request);
}
