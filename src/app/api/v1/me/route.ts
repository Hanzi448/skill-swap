import { createMeHandler } from "@/lib/server/auth/me-handler";
import { db } from "@/lib/server/db";
import { profileRoute } from "@/lib/server/profile/route";

export const runtime = "nodejs";
export const GET = createMeHandler(db, process.env.JWT_SECRET ?? "");
export const PATCH = profileRoute("profile");
