import { suspensionAppealRoute } from "@/lib/server/moderation/route";
const handler = suspensionAppealRoute("appeals");
export const GET = handler;
export const POST = handler;
