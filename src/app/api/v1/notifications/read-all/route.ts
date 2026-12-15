import { notificationRoute } from "@/lib/server/notifications/route";
const handler = notificationRoute("read-all");
export const POST = (request: Request) => handler(request);
