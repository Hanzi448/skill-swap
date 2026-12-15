import "server-only";
import { db } from "../db";
import { createReviewHandler } from "./handler";
export function reviewRoute(route: Parameters<typeof createReviewHandler>[0]) {
  return createReviewHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
