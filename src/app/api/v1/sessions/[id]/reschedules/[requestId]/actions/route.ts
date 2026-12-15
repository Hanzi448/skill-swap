import { sessionRoute } from "@/lib/server/sessions/route";
const handler = sessionRoute("reschedule-actions");
export async function POST(request: Request, context: RouteContext<"/api/v1/sessions/[id]/reschedules/[requestId]/actions">) { const { id, requestId } = await context.params; return handler(request, id, requestId); }
