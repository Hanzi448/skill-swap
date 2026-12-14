import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
export const GET = (request: Request) => marketplaceRoute("bookmarks")(request);
