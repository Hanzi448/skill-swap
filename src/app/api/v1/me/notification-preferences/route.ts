import { notificationRoute } from "@/lib/server/notifications/route";
const handler = notificationRoute("preferences");
export const GET = (request: Request) => handler(request);
export const PATCH = (request: Request) => handler(request);
