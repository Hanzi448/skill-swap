import "server-only";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { paginationInput } from "../../validation/marketplace";
import { availabilityFields, availableMemberIds, validAvailability } from "./availability-search";
import { mediaUrl } from "../media/handler";

const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers });
const filters = paginationInput.extend({
  q: z.string().trim().max(120).optional(), skillId: z.uuid().optional(), categoryId: z.uuid().optional(),
  mode: z.enum(["REMOTE", "ONSITE"]).optional(), kind: z.enum(["OFFER", "REQUEST"]).optional(), location: z.string().trim().max(255).optional(),
  ...availabilityFields,
}).strict();
const publicMember = { id: true, name: true, bio: true, location: true, remoteOk: true, onsiteOk: true, avatarKey: true } satisfies Prisma.MemberSelect;
const memberDto = <T extends { avatarKey: string | null }>(member: T) => {
  const { avatarKey, ...rest } = member;
  return { ...rest, avatarUrl: mediaUrl(avatarKey, process.env.CLOUDINARY_CLOUD_NAME) };
};

export function createMemberDiscoveryHandler(db: PrismaClient) {
  return async (request: Request, id?: string): Promise<Response> => {
    try {
      if (id !== undefined) {
        if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND", "The member was not found.");
        const params = new URL(request.url).searchParams;
        if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) return fail(400, "INVALID_INPUT", "Invalid request.");
        const pages = z.strictObject({ skillsPage: z.coerce.number().int().min(1).max(1_000_000).default(1), portfolioPage: z.coerce.number().int().min(1).max(1_000_000).default(1) }).safeParse(Object.fromEntries(params));
        if (!pages.success) return fail(400, "INVALID_INPUT", "Invalid request.");
        const { skillsPage, portfolioPage } = pages.data, limit = 20;
        const data = await db.member.findFirst({ where: { id, status: "ACTIVE" }, select: {
          ...publicMember,
          skills: { where: { skill: { status: "APPROVED", category: { active: true } } }, select: { kind: true, proficiency: true, skill: { select: { id: true, name: true, category: { select: { id: true, name: true } } } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (skillsPage - 1) * limit, take: limit },
          portfolio: { select: { id: true, title: true, description: true, link: true, imageKey: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (portfolioPage - 1) * limit, take: limit },
        } });
        if (!data) return fail(404, "NOT_FOUND", "The member was not found.");
        const [skillsTotal, portfolioTotal] = await db.$transaction([
          db.memberSkill.count({ where: { memberId: id, skill: { status: "APPROVED", category: { active: true } } } }),
          db.portfolioItem.count({ where: { memberId: id } }),
        ]);
        const { portfolio, ...member } = data;
        return Response.json({ data: { ...memberDto(member), portfolio: portfolio.map(({ imageKey, ...item }) => ({ ...item, imageUrl: mediaUrl(imageKey, process.env.CLOUDINARY_CLOUD_NAME) })) }, meta: { skills: { page: skillsPage, limit, total: skillsTotal }, portfolio: { page: portfolioPage, limit, total: portfolioTotal } } }, { headers });
      }
      const params = new URL(request.url).searchParams;
      if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) return fail(400, "INVALID_INPUT", "Invalid request.");
      const parsed = filters.safeParse(Object.fromEntries(params));
      if (!parsed.success || !validAvailability(parsed.data)) return fail(400, "INVALID_INPUT", "Invalid request.");
      const { q, skillId, categoryId, mode, kind, location, page, limit } = parsed.data;
      const available = await availableMemberIds(db, parsed.data);
      const where: Prisma.MemberWhereInput = {
        status: "ACTIVE", ...(available && { id: { in: available } }), ...(mode === "REMOTE" ? { remoteOk: true } : mode === "ONSITE" ? { onsiteOk: true } : {}),
        ...(location && { location: { contains: location, mode: "insensitive" } }),
        ...(q && { OR: [{ name: { contains: q, mode: "insensitive" } }, { bio: { contains: q, mode: "insensitive" } }, { skills: { some: { skill: { name: { contains: q, mode: "insensitive" }, status: "APPROVED", category: { active: true } } } } }] }),
        ...((skillId || categoryId || kind) && { skills: { some: {
          ...(kind && { kind: kind === "OFFER" ? "OFFERED" : "WANTED" }),
          skill: { status: "APPROVED", category: { active: true }, ...(skillId && { id: skillId }), ...(categoryId && { categoryId }) },
        } } }),
      };
      const [data, total] = await db.$transaction([
        db.member.findMany({ where, select: publicMember, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
        db.member.count({ where }),
      ]);
      return Response.json({ data: data.map(memberDto), meta: { page, limit, total } }, { headers });
    } catch { return fail(500, "INTERNAL_ERROR", "The request could not be completed."); }
  };
}
