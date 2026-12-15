import { proposalRoute } from "@/lib/server/proposals/route";
export const runtime = "nodejs";
export const POST = async (request: Request, context: RouteContext<"/api/v1/proposals/[id]/actions">) => proposalRoute("actions")(request, (await context.params).id);
