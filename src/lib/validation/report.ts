import { z } from "zod";

export const reportInput = z.strictObject({
  targetType: z.enum(["MEMBER", "POST", "REVIEW", "APPEAL"]),
  targetId: z.uuid(),
  reason: z.enum(["SPAM", "HARASSMENT", "FRAUD", "INAPPROPRIATE", "OTHER"]),
  details: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)),
});
