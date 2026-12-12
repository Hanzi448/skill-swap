import "server-only";

import { z } from "zod";
import { isValidPassword, normalizeEmail } from "../server/auth/credentials";

const email = z.string().trim().max(320).email().transform(normalizeEmail);
const password = z.string().refine(
  isValidPassword,
  "Password must be at least 8 characters and no more than 72 UTF-8 bytes.",
);
const name = z.string().trim().min(1).max(120).refine((value) => !/[<>]/.test(value), "HTML is not allowed.");
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const registerInput = z.strictObject({ name, email, password });
export const loginInput = z.strictObject({ email, password });
export const emailInput = z.strictObject({ email });
export const verifyInput = z.strictObject({ token });
export const resetPasswordInput = z.strictObject({ token, newPassword: password });
