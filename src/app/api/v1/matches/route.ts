import { db } from "@/lib/server/db";
import { createMatchListHandler } from "@/lib/server/matching/list";

export const runtime = "nodejs";
export const GET = (request: Request) => createMatchListHandler(db, process.env.JWT_SECRET ?? "")(request);
