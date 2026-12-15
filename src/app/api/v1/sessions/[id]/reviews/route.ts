import { reviewRoute } from "@/lib/server/reviews/route";
const handler = reviewRoute("session");
export async function GET(request: Request, context: RouteContext<"/api/v1/sessions/[id]/reviews">) { return handler(request, (await context.params).id); }
export async function POST(request: Request, context: RouteContext<"/api/v1/sessions/[id]/reviews">) { return handler(request, (await context.params).id); }
