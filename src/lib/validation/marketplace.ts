import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/[<>]/.test(value));
const expiry = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable();
export const postInput = z.strictObject({
  skillId: z.uuid(), kind: z.enum(["OFFER", "REQUEST"]), title: text(120), scope: text(2000),
  durationMinutes: z.number().int().min(15).max(480), mode: z.enum(["REMOTE", "ONSITE"]),
  location: text(255).nullable().default(null), expiresAt: expiry.default(null),
}).refine((post) => post.mode !== "ONSITE" || !!post.location, { path: ["location"], message: "Location is required for in-person posts." })
  .refine((post) => !post.expiresAt || post.expiresAt.getTime() > Date.now(), { path: ["expiresAt"], message: "Expiry must be in the future." });

export const postPatchInput = z.strictObject({
  skillId: z.uuid().optional(), kind: z.enum(["OFFER", "REQUEST"]).optional(), title: text(120).optional(), scope: text(2000).optional(),
  durationMinutes: z.number().int().min(15).max(480).optional(), mode: z.enum(["REMOTE", "ONSITE"]).optional(),
  location: text(255).nullable().optional(), expiresAt: expiry.optional(),
}).refine((post) => Object.keys(post).length > 0);

export const paginationInput = z.object({ page: z.coerce.number().int().min(1).max(1_000_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
