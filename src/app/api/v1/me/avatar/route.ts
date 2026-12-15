import { mediaRoute } from "@/lib/server/media/route";

export const runtime = "nodejs";
export const PUT = (request: Request) => mediaRoute("avatar")(request);
export const DELETE = (request: Request) => mediaRoute("avatar")(request);
