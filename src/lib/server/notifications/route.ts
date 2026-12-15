import "server-only";
import { db } from "../db";
import { createNotificationHandler } from "./handler";
export function notificationRoute(route: Parameters<typeof createNotificationHandler>[0]) {
  return createNotificationHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
