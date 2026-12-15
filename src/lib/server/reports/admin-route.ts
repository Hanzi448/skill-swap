import "server-only";
import { db } from "../db";
import { createAdminReportHandler } from "./admin-handler";

export function adminReportRoute(route: Parameters<typeof createAdminReportHandler>[0]) {
  return createAdminReportHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
