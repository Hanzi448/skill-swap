import { sessionRoute } from "@/lib/server/sessions/route";
const handler = sessionRoute("actions");
export async function POST(request: Request, context: RouteContext<"/api/v1/sessions/[id]/actions">) { return handler(request, (await context.params).id); }
