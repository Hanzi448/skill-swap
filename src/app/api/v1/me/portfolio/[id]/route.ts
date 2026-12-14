import { profileItemRoute } from "@/lib/server/profile/route";
export const runtime = "nodejs";
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return profileItemRoute("portfolio-item")(request, (await params).id);
}
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return profileItemRoute("portfolio-item")(request, (await params).id);
}
