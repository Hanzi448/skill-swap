import { profileItemRoute } from "@/lib/server/profile/route";
export const runtime = "nodejs";
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return profileItemRoute("skill")(request, (await params).id);
}
