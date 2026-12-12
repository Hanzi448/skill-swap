import type { Prisma } from "../src/generated/prisma/client";

/** Caller supplies approved data and owns the transaction and environment checks. */
export async function seedCatalog(tx: Prisma.TransactionClient, names: readonly string[]) {
  for (const name of names) {
    await tx.skillCategory.upsert({
      where: { name },
      create: { name },
      update: {},
    });
  }
}
