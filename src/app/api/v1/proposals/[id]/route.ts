import { proposalRoute } from "@/lib/server/proposals/route";
export const runtime = "nodejs";
export const GET = async (request: Request, context: RouteContext<"/api/v1/proposals/[id]">) => proposalRoute("detail")(request, (await context.params).id);
