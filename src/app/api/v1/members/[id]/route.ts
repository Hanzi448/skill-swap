import { db } from "@/lib/server/db";
import { createMemberDiscoveryHandler } from "@/lib/server/marketplace/discovery";
export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) { return createMemberDiscoveryHandler(db)(request, (await params).id); }
