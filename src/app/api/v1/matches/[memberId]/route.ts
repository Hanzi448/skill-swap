import { db } from "@/lib/server/db";
import { createMatchDetailHandler } from "@/lib/server/matching/detail";

export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ memberId: string }> }) {
  return createMatchDetailHandler(db, process.env.JWT_SECRET ?? "")(request, (await params).memberId);
}
