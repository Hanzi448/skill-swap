import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";
import type { DeliveryResult, EmailMessage } from "./transport";

const payloadSchema = z.object({ message: z.string().min(1).max(2000), sessionId: z.uuid().optional(), proposalId: z.uuid().optional(), version: z.number().int().positive().optional() }).strict();
type Transport = { send(message: EmailMessage): Promise<DeliveryResult> };
const leaseMs = 120_000;

/** Queue each due reminder once per recipient, session version and lead time. */
export async function queueSessionReminders(db: PrismaClient, limit: number, now = new Date()) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid batch size");
  // Filter already queued versions in SQL so old reminders cannot starve later sessions.
  const due = await db.$queryRaw<{ id: string }[]>`
    SELECT s.id FROM "Session" s WHERE s.status = 'CONFIRMED'
      AND s."startAt" > ${now} AND s."startAt" <= ${new Date(now.getTime() + 24 * 60 * 60_000)}
      AND EXISTS (SELECT 1 FROM (VALUES (s."memberAId"), (s."memberBId")) AS recipient(id)
        CROSS JOIN (VALUES (24), (1)) AS lead(hours)
        WHERE s."startAt" <= ${now}::timestamptz + lead.hours * interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n."memberId" = recipient.id
            AND n."eventKey" = 'reminder/' || s.id || '/' || s.version || '/' || lead.hours))
    ORDER BY s."startAt", s.id LIMIT ${limit}`;
  let queued = 0;
  for (const { id } of due) {
    queued += await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${id} FOR UPDATE`;
      const session = await tx.session.findUnique({ where: { id } });
      if (!session || session.status !== "CONFIRMED" || session.startAt <= now) return 0;
      let count = 0;
      for (const hours of [24, 1]) {
        if (session.startAt.getTime() - now.getTime() > hours * 60 * 60_000) continue;
        for (const memberId of [session.memberAId, session.memberBId]) {
          const eventKey = `reminder/${id}/${session.version}/${hours}`;
          const message = `Your session starts in less than ${hours === 24 ? "24 hours" : "1 hour"}.`;
          const created = await tx.notification.createMany({ data: [{ memberId, eventKey, type: "session.reminder", message, entityId: id }], skipDuplicates: true });
          if (created.count) {
            await tx.emailOutbox.create({ data: { memberId, eventKey, template: "session.reminder", payload: { sessionId: id, version: session.version, message }, nextAttemptAt: now } });
            count++;
          }
        }
      }
      return count;
    });
  }
  return queued;
}

async function claim(db: PrismaClient, now: Date) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "EmailOutbox"
      WHERE template IN ('proposal.event', 'session.event', 'review.event', 'session.reminder')
      AND ((status = 'PENDING' AND "nextAttemptAt" <= ${now}) OR (status = 'PROCESSING' AND "leaseUntil" <= ${now}))
      ORDER BY "nextAttemptAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!rows.length) return null;
    const row = await tx.emailOutbox.findUniqueOrThrow({ where: { id: rows[0].id } });
    if (row.attempts >= 5) {
      await tx.emailOutbox.update({ where: { id: row.id }, data: { status: "FAILED", leaseUntil: null, lastError: "delivery_attempts_exhausted", payload: {} } });
      return { exhausted: true as const };
    }
    const leaseUntil = new Date(now.getTime() + leaseMs);
    return { exhausted: false as const, leaseUntil, row: await tx.emailOutbox.update({ where: { id: row.id }, data: { status: "PROCESSING", attempts: { increment: 1 }, leaseUntil } }) };
  });
}

export async function processEventEmailBatch(db: PrismaClient, options: { transport: Transport; appUrl: string; limit: number; now?: Date }) {
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 5) throw new Error("Invalid batch size");
  const url = new URL(options.appUrl);
  if (url.username || url.password || !["http:", "https:"].includes(url.protocol) || (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new Error("Invalid APP_URL");
  const counts = { processed: 0, sent: 0, failed: 0, retrying: 0, lostLease: 0, skipped: 0 };
  for (let i = 0; i < options.limit; i++) {
    const now = options.now ?? new Date(), item = await claim(db, now);
    if (!item) break;
    counts.processed++;
    if (item.exhausted) { counts.failed++; continue; }
    const { row, leaseUntil } = item, where = { id: row.id, status: "PROCESSING" as const, leaseUntil };
    const finish = async (reason: string, skipped = false) => {
      const updated = await db.emailOutbox.updateMany({ where, data: { status: "FAILED", leaseUntil: null, lastError: reason, payload: {} } });
      if (!updated.count) counts.lostLease++; else if (skipped) counts.skipped++; else counts.failed++;
    };
    const payload = payloadSchema.safeParse(row.payload);
    if (!payload.success || (row.template === "proposal.event" ? !payload.data.proposalId : !payload.data.sessionId) || (row.template === "session.reminder" && !payload.data.version)) { await finish("invalid_event_payload"); continue; }
    const member = await db.member.findUnique({ where: { id: row.memberId }, select: { email: true, status: true, preference: true } });
    if (!member || member.status !== "ACTIVE" || (row.template === "review.event" && member.preference?.reviewEmail === false) || (row.template === "session.reminder" && member.preference?.reminderEmail === false)) { await finish("delivery_suppressed", true); continue; }
    if (row.template === "session.reminder") {
      const session = await db.session.findFirst({ where: { id: payload.data.sessionId, status: "CONFIRMED", version: payload.data.version, startAt: { gt: options.now ?? new Date() }, OR: [{ memberAId: row.memberId }, { memberBId: row.memberId }] }, select: { id: true } });
      if (!session) { await finish("reminder_stale", true); continue; }
    }
    if ((options.now ?? new Date()) >= leaseUntil) { counts.lostLease++; continue; }
    const path = row.template === "proposal.event" ? "/proposals" : `/sessions?session=${payload.data.sessionId}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<DeliveryResult>((resolve) => { timer = setTimeout(() => resolve({ ok: false, retryable: true, reason: "network_error" }), 8_000); });
    const sending = Promise.resolve().then(() => options.transport.send({ to: member.email, subject: "SkillSwap update", text: `${payload.data.message}\n\n${new URL(path, url)}`, idempotencyKey: `event-email/${row.id}` })).catch((): DeliveryResult => ({ ok: false, retryable: true, reason: "network_error" }));
    const result = await Promise.race([sending, timeout]); clearTimeout(timer);
    if (result.ok) {
      const updated = await db.emailOutbox.updateMany({ where, data: { status: "SENT", leaseUntil: null, providerId: result.providerId, lastError: null, payload: {} } });
      if (updated.count) counts.sent++; else counts.lostLease++;
    } else if (result.retryable && row.attempts < 5) {
      const updated = await db.emailOutbox.updateMany({ where, data: { status: "PENDING", leaseUntil: null, nextAttemptAt: new Date(now.getTime() + 60_000 * 2 ** (row.attempts - 1)), lastError: result.reason } });
      if (updated.count) counts.retrying++; else counts.lostLease++;
    } else await finish(result.reason);
  }
  return counts;
}
