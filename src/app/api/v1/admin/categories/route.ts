import { moderationCatalogRoute, moderationReadRoute } from "@/lib/server/moderation/route";
export const GET = moderationReadRoute("categories");
const create = moderationCatalogRoute("category-create");
export const POST = (request: Request) => create(request);
