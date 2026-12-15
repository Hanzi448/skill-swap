import "server-only";
import { db } from "../db";
import { createReportHandler } from "./handler";

export function reportRoute(route: Parameters<typeof createReportHandler>[0]) {
  return createReportHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
