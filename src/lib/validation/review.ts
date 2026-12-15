import { z } from "zod";

const comment = z.string().trim().max(2000).refine((value) => !/[<>]/.test(value)).nullable();
export const reviewCreate = z.strictObject({ rating: z.number().int().min(1).max(5), comment: comment.optional() });
export const reviewPatch = z.strictObject({ rating: z.number().int().min(1).max(5).optional(), comment: comment.optional() }).refine((value) => Object.keys(value).length > 0);
