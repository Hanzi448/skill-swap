import { mediaRoute } from "@/lib/server/media/route";

export const runtime = "nodejs";
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return mediaRoute("portfolio")(request, (await params).id);
}
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return mediaRoute("portfolio")(request, (await params).id);
}
