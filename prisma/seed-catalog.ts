import type { Prisma } from "../src/generated/prisma/client";
import { z } from "zod";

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

const catalogName = z.string().trim().min(1).max(120).refine((value) => !/[<>]/.test(value));
export const approvedCatalogInput = z.array(z.strictObject({ name: catalogName, skills: z.array(catalogName).min(1).max(100) })).min(1).max(100).superRefine((categories, context) => {
  const names = new Set<string>();
  for (const [index, category] of categories.entries()) {
    const key = category.name.toLocaleLowerCase("en-US");
    if (names.has(key)) context.addIssue({ code: "custom", message: "Duplicate category.", path: [index, "name"] });
    names.add(key);
    const skills = category.skills.map((name) => name.toLocaleLowerCase("en-US"));
    if (new Set(skills).size !== skills.length) context.addIssue({ code: "custom", message: "Duplicate skill.", path: [index, "skills"] });
  }
});

/** Adds explicitly approved catalog entries without changing existing records or statuses. */
export async function seedApprovedCatalog(tx: Prisma.TransactionClient, input: unknown) {
  const categories = approvedCatalogInput.parse(input);
  for (const category of categories) {
    const row = await tx.skillCategory.upsert({ where: { name: category.name }, create: { name: category.name }, update: {}, select: { id: true } });
    await tx.skill.createMany({ data: category.skills.map((name) => ({ categoryId: row.id, name: name.toLocaleLowerCase("en-US"), status: "APPROVED" as const })), skipDuplicates: true });
  }
}
