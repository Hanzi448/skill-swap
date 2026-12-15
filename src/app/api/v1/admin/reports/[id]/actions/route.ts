import { adminReportRoute } from "@/lib/server/reports/admin-route";
const handler = adminReportRoute("action");
export const POST = async (request: Request, context: RouteContext<"/api/v1/admin/reports/[id]/actions">) => handler(request, (await context.params).id);
