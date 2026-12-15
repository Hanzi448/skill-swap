import { moderationMemberRoute } from "@/lib/server/moderation/route";
export const POST = async (request: Request, context: RouteContext<"/api/v1/admin/members/[id]/actions">) => moderationMemberRoute(request, (await context.params).id);
