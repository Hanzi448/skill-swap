import { profileRoute } from "@/lib/server/profile/route";
export const runtime = "nodejs";
export const GET = profileRoute("portfolio");
export const POST = profileRoute("portfolio");
