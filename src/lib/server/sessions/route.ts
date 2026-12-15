import "server-only";
import { db } from "../db";
import { createSessionHandler } from "./handler";

export function sessionRoute(route: Parameters<typeof createSessionHandler>[0]) {
  return createSessionHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
