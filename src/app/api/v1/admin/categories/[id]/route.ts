import { moderationCatalogRoute } from "@/lib/server/moderation/route";
const handler = moderationCatalogRoute("category-edit");
export const PATCH = async (request: Request, context: RouteContext<"/api/v1/admin/categories/[id]">) => handler(request, (await context.params).id);
