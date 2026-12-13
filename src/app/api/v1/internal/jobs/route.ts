import { db } from "@/lib/server/db";
import { createSecurityJobHandler } from "@/lib/server/email/job-handler";
import { createSmtpTransport, smtpConfig } from "@/lib/server/email/smtp";
import { processSecurityEmailBatch } from "@/lib/server/email/security-outbox";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { CRON_SECRET, JWT_SECRET, APP_URL } = process.env;
  const smtp = smtpConfig(process.env);
  return createSecurityJobHandler({
    cronSecret: CRON_SECRET,
    ready: () => Boolean(JWT_SECRET && Buffer.byteLength(JWT_SECRET, "utf8") >= 32 && APP_URL && smtp),
    runBatch: () => {
      if (!JWT_SECRET || !APP_URL || !smtp) throw new Error("Job is not configured");
      return processSecurityEmailBatch(db, {
        secret: JWT_SECRET, appUrl: APP_URL, transport: createSmtpTransport(smtp), limit: 5,
      });
    },
  })(request);
}
