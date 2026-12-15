import { sessionRoute } from "@/lib/server/sessions/route";
const handler = sessionRoute("reschedules");
export async function POST(request: Request, context: RouteContext<"/api/v1/sessions/[id]/reschedules">) { return handler(request, (await context.params).id); }
