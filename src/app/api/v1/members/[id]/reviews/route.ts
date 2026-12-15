import { reviewRoute } from "@/lib/server/reviews/route";
const handler = reviewRoute("public");
export async function GET(request: Request, context: RouteContext<"/api/v1/members/[id]/reviews">) { return handler(request, (await context.params).id); }
