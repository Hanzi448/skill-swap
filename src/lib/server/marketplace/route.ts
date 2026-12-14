import "server-only";
import { db } from "../db";
import { createMarketplaceHandler } from "./handler";

export function marketplaceRoute(action: Parameters<typeof createMarketplaceHandler>[0]) {
  return createMarketplaceHandler(action, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
