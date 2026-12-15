import { moderationExchangeRoute } from "@/lib/server/moderation/route";
export const POST = async (request: Request, context: RouteContext<"/api/v1/admin/exchanges/[id]/actions">) => moderationExchangeRoute(request, (await context.params).id);
