import "server-only";

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/client";
import { registerInput } from "../../validation/auth";
import { hashPassword } from "./credentials";
import { queueSecurityEmailInTransaction } from "./security-email";

/** Explicitly invoked by a trusted seed runner; never promotes an existing member. */
export async function seedAdmin(db: PrismaClient, credentials: unknown, secret: string, now = new Date()): Promise<"created" | "exists" | "conflict"> {
  const { name, email, password } = registerInput.parse(credentials);
  const passwordHash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    const id = randomUUID();
    const result = await tx.member.createMany({ data: [{ id, name, email, passwordHash, timezone: "UTC", role: "ADMIN" }], skipDuplicates: true });
    if (result.count) {
      await queueSecurityEmailInTransaction(tx, id, "VERIFY", secret, now);
      return "created";
    }
    const existing = await tx.member.findUniqueOrThrow({ where: { email }, select: { role: true } });
    return existing.role === "ADMIN" ? "exists" : "conflict";
  });
}
