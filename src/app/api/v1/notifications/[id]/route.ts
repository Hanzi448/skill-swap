import { notificationRoute } from "@/lib/server/notifications/route";
const handler = notificationRoute("item");
export const PATCH = async (request: Request, context: RouteContext<"/api/v1/notifications/[id]">) => handler(request, (await context.params).id);
