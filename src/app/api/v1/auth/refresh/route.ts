import { sessionRoute } from "@/lib/server/auth/route-handler";
export const runtime = "nodejs";
export const POST = sessionRoute("refresh");
