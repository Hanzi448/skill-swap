import "server-only";
import { db } from "../db";
import { createProposalHandler } from "./handler";

export function proposalRoute(route: Parameters<typeof createProposalHandler>[0]) {
  return createProposalHandler(route, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
