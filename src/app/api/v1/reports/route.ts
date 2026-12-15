import { reportRoute } from "@/lib/server/reports/route";
const handler = reportRoute("create");
export const POST = (request: Request) => handler(request);
