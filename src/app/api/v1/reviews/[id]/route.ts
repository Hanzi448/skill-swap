import { reviewRoute } from "@/lib/server/reviews/route";
const handler = reviewRoute("edit");
export async function PATCH(request: Request, context: RouteContext<"/api/v1/reviews/[id]">) { return handler(request, (await context.params).id); }
