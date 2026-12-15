import { z } from "zod";

const startAt = z.iso.datetime({ offset: true });
const meetingLink = z.url({ protocol: /^https?$/ }).max(2048).refine((value) => !/[<>]/.test(value)).optional();
const location = z.string().trim().min(1).max(255).refine((value) => !/[<>]/.test(value)).optional();
const details = { startAt, meetingLink, location };

export const sessionCreate = z.strictObject({ proposalId: z.uuid(), ...details });
export const sessionAction = z.strictObject({ action: z.enum(["CONFIRM", "CANCEL", "COMPLETE"]), expectedVersion: z.number().int().positive() });
export const rescheduleCreate = z.strictObject({ ...details, expectedVersion: z.number().int().positive() });
export const rescheduleAction = z.strictObject({ action: z.enum(["ACCEPT", "REJECT", "WITHDRAW"]), expectedVersion: z.number().int().positive() });
