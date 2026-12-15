import { adminReportRoute } from "@/lib/server/reports/admin-route";
const handler = adminReportRoute("queue");
export const GET = (request: Request) => handler(request);
