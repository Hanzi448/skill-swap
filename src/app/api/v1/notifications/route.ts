import { notificationRoute } from "@/lib/server/notifications/route";
const handler = notificationRoute("collection");
export const GET = (request: Request) => handler(request);
