import { profileRoute } from "@/lib/server/profile/route";
export const runtime = "nodejs";
export const GET = profileRoute("skills");
export const POST = profileRoute("skills");
