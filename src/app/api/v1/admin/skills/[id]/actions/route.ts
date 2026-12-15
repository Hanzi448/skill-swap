import { moderationCatalogRoute } from "@/lib/server/moderation/route";
const handler = moderationCatalogRoute("skill-action");
export const POST = async (request: Request, context: RouteContext<"/api/v1/admin/skills/[id]/actions">) => handler(request, (await context.params).id);
