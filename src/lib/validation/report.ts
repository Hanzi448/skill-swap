import { z } from "zod";

// Appeals have a separate authorization question and are not accepted here yet.
export const reportInput = z.strictObject({
  targetType: z.enum(["MEMBER", "POST", "REVIEW"]),
  targetId: z.uuid(),
  reason: z.enum(["SPAM", "HARASSMENT", "FRAUD", "INAPPROPRIATE", "OTHER"]),
  details: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)),
});
