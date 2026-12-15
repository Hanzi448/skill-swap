import { sessionRoute } from "@/lib/server/sessions/route";
const handler = sessionRoute("collection");
export const GET = (request: Request) => handler(request);
export const POST = (request: Request) => handler(request);
