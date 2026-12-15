import "server-only";
import { db } from "../db";
import { trustedClientIp } from "../auth/request-handler";
import { createSuspensionAppealHandler } from "./appeal-handler";
import { createCatalogModerationHandler } from "./catalog-handler";
import { createContentModerationHandler } from "./content-handler";
import { createExchangeModerationHandler } from "./exchange-handler";
import { createMemberModerationHandler } from "./member-handler";
import { createModerationReadHandler } from "./read-handler";

const deps = { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" };
export const moderationReadRoute = (route: Parameters<typeof createModerationReadHandler>[0]) => createModerationReadHandler(route, deps);
export const moderationCatalogRoute = (route: Parameters<typeof createCatalogModerationHandler>[0]) => createCatalogModerationHandler(route, deps);
export const moderationMemberRoute = createMemberModerationHandler(deps);
export const moderationContentRoute = createContentModerationHandler(deps);
export const moderationExchangeRoute = createExchangeModerationHandler(deps);
export const suspensionAppealRoute = (route: Parameters<typeof createSuspensionAppealHandler>[0]) => createSuspensionAppealHandler(route, { ...deps, secureCookies: process.env.NODE_ENV === "production", clientIp: trustedClientIp });
