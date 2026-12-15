import { z } from "zod";

export const proposalTerms = z.strictObject({
  offeredSkillId: z.uuid(),
  requestedSkillId: z.uuid(),
  scope: z.string().trim().min(1).max(2000).refine((value) => !/[<>]/.test(value)),
  durationMinutes: z.number().int().min(15).max(480),
  mode: z.enum(["REMOTE", "ONSITE"]),
});

export const proposalCreate = proposalTerms.extend({ recipientId: z.uuid(), postId: z.uuid().optional() });
export const proposalAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("COUNTER"), expectedRevisionId: z.uuid(), terms: proposalTerms }),
  z.strictObject({ action: z.enum(["ACCEPT", "REJECT", "WITHDRAW", "CANCEL"]), expectedRevisionId: z.uuid() }),
]);
