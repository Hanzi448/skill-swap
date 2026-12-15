import { createHash } from "node:crypto";
import type { Prisma } from "../src/generated/prisma/client";
import { approvedCatalogInput, seedApprovedCatalog } from "./seed-catalog";

// Stable UUIDs let reruns add missing demo records without changing existing ones.
function demoId(key: string) {
  const hex = createHash("sha256").update(`skillswap-demo-v1:${key}`).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = "8";
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

/** Caller checks the environment, supplies a password hash and owns the transaction. */
export async function seedDemo(tx: Prisma.TransactionClient, approved: unknown, synthetic: unknown, passwordHash: string, now = new Date()) {
  const starterCatalog = approvedCatalogInput.parse(approved), demoCatalog = approvedCatalogInput.parse(synthetic);
  const catalog = [...starterCatalog, ...demoCatalog];
  const requested = catalog.flatMap((category) => category.skills.map((name) => ({ category: category.name, name: name.toLocaleLowerCase("en-US") })));
  if (requested.length !== 50 || new Set(requested.map(({ category, name }) => `${category}:${name}`)).size !== 50 || !requested.slice(10).every(({ name }) => name.startsWith("demo: "))) throw new Error("Invalid demo catalog.");
  await seedApprovedCatalog(tx, starterCatalog);
  await seedApprovedCatalog(tx, demoCatalog);
  const skills: string[] = [];
  for (const item of requested) {
    const skill = await tx.skill.findFirst({ where: { name: item.name, category: { name: item.category, active: true }, status: "APPROVED" }, select: { id: true } });
    if (!skill) throw new Error("A catalog entry is unavailable; existing records were not changed.");
    skills.push(skill.id);
  }

  const members = Array.from({ length: 31 }, (_, i) => ({
    id: demoId(`member:${i}`), email: i === 0 ? "admin@demo.invalid" : `member${String(i).padStart(2, "0")}@demo.invalid`,
    name: i === 0 ? "Demo Administrator" : `Demo Member ${String(i).padStart(2, "0")}`, passwordHash,
    verifiedAt: now, timezone: "UTC", remoteOk: true, onsiteOk: i % 3 === 0,
    location: i % 3 === 0 ? "Demo location" : null,
    bio: "Synthetic local demo account.",
    role: i === 0 ? "ADMIN" as const : "MEMBER" as const,
  }));
  const collisions = await tx.member.findMany({ where: { OR: [{ id: { in: members.map((m) => m.id) } }, { email: { in: members.map((m) => m.email) } }] }, select: { id: true, email: true } });
  if (collisions.some((row) => !members.some((member) => member.id === row.id && member.email === row.email))) throw new Error("Demo member identifier is already in use.");
  await tx.member.createMany({ data: members, skipDuplicates: true });
  await tx.memberSkill.createMany({ data: members.flatMap((member, i) => [
    { id: demoId(`offered:${i}`), memberId: member.id, skillId: skills[i % 50], kind: "OFFERED" as const, proficiency: "INTERMEDIATE" as const },
    { id: demoId(`wanted:${i}`), memberId: member.id, skillId: skills[(i + 1) % 50], kind: "WANTED" as const, proficiency: "BEGINNER" as const },
  ]), skipDuplicates: true });
  await tx.availability.createMany({ data: members.flatMap((member, i) => Array.from({ length: 7 }, (_, weekday) => ({ id: demoId(`availability:${i}:${weekday}`), memberId: member.id, weekday, startMinute: 540 + (i % 3) * 30, endMinute: 1020 }))), skipDuplicates: true });
  await tx.servicePost.createMany({ data: Array.from({ length: 100 }, (_, i) => ({
    id: demoId(`post:${i}`), memberId: members[1 + i % 30].id, skillId: skills[i % 50], kind: i % 2 === 0 ? "OFFER" as const : "REQUEST" as const,
    title: `Demo ${i % 2 === 0 ? "offer" : "request"} ${i + 1}`, scope: "Synthetic example for the local SkillSwap demo.", durationMinutes: 60, mode: "REMOTE" as const,
  })), skipDuplicates: true });

  for (let i = 0; i < 6; i++) {
    const a = members[i + 1].id, b = members[i + 2].id, proposalId = demoId(`proposal:${i}`), revisionId = demoId(`revision:${i}`);
    const existing = await tx.proposal.findUnique({ where: { id: proposalId }, select: { memberAId: true, memberBId: true } });
    if (existing) {
      if (existing.memberAId !== a || existing.memberBId !== b) throw new Error("Demo proposal identifier is already in use.");
      continue;
    }
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const completed = i < 3, start = new Date(midnight + (completed ? -7 : 7) * 86400000 + (10 + i) * 3600000), end = new Date(start.getTime() + 3600000);
    const acceptedAt = new Date(completed ? start.getTime() - 86400000 : now.getTime() - 3600000), createdAt = new Date(acceptedAt.getTime() - 3600000);
    await tx.proposal.create({ data: { id: proposalId, memberAId: a, memberBId: b, status: "ACCEPTED", createdAt, acceptedAt, expiresAt: new Date(createdAt.getTime() + 7 * 86400000) } });
    await tx.proposalRevision.create({ data: { id: revisionId, proposalId, sequence: 1, authorId: a, offeredSkillId: skills[(i + 1) % 50], requestedSkillId: skills[(i + 2) % 50], scope: "Synthetic demo exchange.", durationMinutes: 60, mode: "REMOTE", createdAt } });
    await tx.proposal.update({ where: { id: proposalId }, data: { currentRevisionId: revisionId } });
    const sessionId = demoId(`session:${i}`);
    await tx.session.create({ data: { id: sessionId, proposalId, memberAId: a, memberBId: b, proposedById: a, startAt: start, endAt: end, mode: "REMOTE", meetingLink: "https://example.invalid/demo", status: completed ? "COMPLETED" : "CONFIRMED", createdAt: acceptedAt, confirmedAAt: acceptedAt, confirmedBAt: acceptedAt, ...(completed ? { completedAt: end } : {}) } });
    if (completed) await tx.review.createMany({ data: [
      { id: demoId(`review:${i}:a`), sessionId, reviewerId: a, revieweeId: b, rating: 5, comment: "Synthetic demo review." },
      { id: demoId(`review:${i}:b`), sessionId, reviewerId: b, revieweeId: a, rating: 4, comment: "Synthetic demo review." },
    ] });
  }
  await tx.report.createMany({ data: [{ id: demoId("report:0"), reporterId: members[2].id, targetPostId: demoId("post:0"), reason: "OTHER", details: "Synthetic report for the local demo." }], skipDuplicates: true });
}
