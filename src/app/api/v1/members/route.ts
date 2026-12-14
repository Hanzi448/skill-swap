import { db } from "@/lib/server/db";
import { createMemberDiscoveryHandler } from "@/lib/server/marketplace/discovery";
export const runtime = "nodejs";
export const GET = (request: Request) => createMemberDiscoveryHandler(db)(request);
