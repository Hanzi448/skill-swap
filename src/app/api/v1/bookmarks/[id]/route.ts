import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function PUT(request: Request, { params }: Context) { return marketplaceRoute("bookmark")(request, (await params).id); }
export async function DELETE(request: Request, { params }: Context) { return marketplaceRoute("bookmark")(request, (await params).id); }
