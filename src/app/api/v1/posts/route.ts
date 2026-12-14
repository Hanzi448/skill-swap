import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
export const GET = (request: Request) => marketplaceRoute("posts")(request);
export const POST = (request: Request) => marketplaceRoute("posts")(request);
