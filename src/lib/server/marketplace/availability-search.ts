import "server-only";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client";

export const availabilityFields = {
  weekday: z.coerce.number().int().min(0).max(6).optional(),
  startMinute: z.coerce.number().int().min(0).max(1439).optional(),
  endMinute: z.coerce.number().int().min(1).max(1440).optional(),
  timezone: z.string().min(1).max(64).refine((value) => {
    if (/^[+-]/.test(value)) return false;
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
  }).optional(),
};
export type AvailabilityFilter = { weekday?: number; startMinute?: number; endMinute?: number; timezone?: string };
export function validAvailability(value: AvailabilityFilter) {
  const parts = [value.weekday, value.startMinute, value.endMinute, value.timezone];
  return parts.every((part) => part === undefined) || (parts.every((part) => part !== undefined) && value.startMinute! < value.endMinute!);
}

/** Compare actual instants in the seven UTC calendar days starting today. */
export async function availableMemberIds(db: PrismaClient, filter: AvailabilityFilter, now = new Date()): Promise<string[] | undefined> {
  if (filter.timezone === undefined) return undefined;
  const { weekday, startMinute, endMinute, timezone } = filter;
  const horizonStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH requested AS MATERIALIZED (
      SELECT instant FROM generate_series(${horizonStart}::timestamptz,
        ${horizonStart}::timestamptz + interval '7 days' - interval '1 minute', interval '1 minute') AS instant
      WHERE extract(isodow FROM instant AT TIME ZONE ${timezone})::int - 1 = ${weekday}::int
        AND (extract(hour FROM instant AT TIME ZONE ${timezone})::int * 60 + extract(minute FROM instant AT TIME ZONE ${timezone})::int) >= ${startMinute}::int
        AND (extract(hour FROM instant AT TIME ZONE ${timezone})::int * 60 + extract(minute FROM instant AT TIME ZONE ${timezone})::int) < ${endMinute}::int
    )
    SELECT DISTINCT m.id FROM "Member" m
    JOIN "Availability" a ON a."memberId" = m.id
    CROSS JOIN requested r
    WHERE m.status = 'ACTIVE' AND a.weekday = extract(isodow FROM r.instant AT TIME ZONE m.timezone)::int - 1
      AND (extract(hour FROM r.instant AT TIME ZONE m.timezone)::int * 60 + extract(minute FROM r.instant AT TIME ZONE m.timezone)::int) >= a."startMinute"
      AND (extract(hour FROM r.instant AT TIME ZONE m.timezone)::int * 60 + extract(minute FROM r.instant AT TIME ZONE m.timezone)::int) < a."endMinute"
  `;
  return rows.map((row) => row.id);
}
