import { authRoute } from "@/lib/server/auth/route-handler";
export const runtime = "nodejs";
export const POST = authRoute("forgot-password");
