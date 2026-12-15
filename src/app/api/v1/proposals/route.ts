import { proposalRoute } from "@/lib/server/proposals/route";
export const runtime = "nodejs";
export const GET = (request: Request) => proposalRoute("collection")(request);
export const POST = (request: Request) => proposalRoute("collection")(request);
