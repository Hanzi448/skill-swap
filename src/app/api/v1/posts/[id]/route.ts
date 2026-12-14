import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) { return marketplaceRoute("post")(request, (await params).id); }
export async function PATCH(request: Request, { params }: Context) { return marketplaceRoute("post")(request, (await params).id); }
export async function DELETE(request: Request, { params }: Context) { return marketplaceRoute("post")(request, (await params).id); }
