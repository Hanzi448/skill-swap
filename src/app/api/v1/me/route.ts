import { createMeHandler } from "@/lib/server/auth/me-handler";
import { db } from "@/lib/server/db";

export const runtime = "nodejs";
export const GET = createMeHandler(db, process.env.JWT_SECRET ?? "");
