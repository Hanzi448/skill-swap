import "server-only";

import { z } from "zod";

const plainText = (max: number) => z.string().trim().max(max).refine((value) => !/[<>]/.test(value), "HTML is not allowed.");
const optionalText = (max: number) => plainText(max).nullable();
const timezone = z.string().trim().min(1).max(64).refine((value) => {
  if (/^[+-]/.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Use a valid IANA time zone.");
const link = z.string().trim().max(2048).refine((value) => {
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
}, "Use an HTTP or HTTPS link.");

export const profileInput = z.strictObject({
  name: plainText(120).refine(Boolean).optional(), bio: optionalText(2000).optional(), timezone: timezone.optional(),
  location: optionalText(255).optional(), remoteOk: z.boolean().optional(), onsiteOk: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide a field to update.");
export const memberSkillInput = z.strictObject({ skillId: z.uuid(), kind: z.enum(["OFFERED", "WANTED"]), proficiency: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]) });
export const skillRequestInput = z.strictObject({ categoryId: z.uuid(), name: plainText(120).refine(Boolean) });
export const portfolioInput = z.strictObject({ title: plainText(120).refine(Boolean), description: plainText(2000), link });
export const portfolioPatchInput = portfolioInput.partial().refine((value) => Object.keys(value).length > 0, "Provide a field to update.");
export const availabilityInput = z.strictObject({ slots: z.array(z.strictObject({
  weekday: z.number().int().min(0).max(6), startMinute: z.number().int().min(0).max(1439), endMinute: z.number().int().min(1).max(1440),
}).refine((slot) => slot.startMinute < slot.endMinute)).max(200) });

export type Slot = z.infer<typeof availabilityInput>["slots"][number];
/** Coalesce overlapping and adjacent intervals on each local weekday. */
export function normalizeAvailability(slots: Slot[]): Slot[] {
  const sorted = [...slots].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const normalized: Slot[] = [];
  for (const slot of sorted) {
    const last = normalized.at(-1);
    if (last && last.weekday === slot.weekday && slot.startMinute <= last.endMinute) last.endMinute = Math.max(last.endMinute, slot.endMinute);
    else normalized.push({ ...slot });
  }
  return normalized;
}
