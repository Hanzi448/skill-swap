import { reportRoute } from "@/lib/server/reports/route";
const handler = reportRoute("mine");
export const GET = (request: Request) => handler(request);
