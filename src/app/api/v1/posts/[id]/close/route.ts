import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) { return marketplaceRoute("close")(request, (await params).id); }
