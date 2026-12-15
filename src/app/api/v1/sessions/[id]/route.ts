import { sessionRoute } from "@/lib/server/sessions/route";
const handler = sessionRoute("detail");
export async function GET(request: Request, context: RouteContext<"/api/v1/sessions/[id]">) { return handler(request, (await context.params).id); }
