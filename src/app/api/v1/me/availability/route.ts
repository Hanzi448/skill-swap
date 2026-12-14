import { profileRoute } from "@/lib/server/profile/route";
export const runtime = "nodejs";
export const GET = profileRoute("availability");
export const PUT = profileRoute("availability");
