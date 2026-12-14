import "server-only";
import { db } from "../db";
import { createProfileHandler } from "./handler";

type Action = Parameters<typeof createProfileHandler>[0];
export function profileItemRoute(action: Action) {
  return createProfileHandler(action, { db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "" });
}
export function profileRoute(action: Action) {
  const handler = profileItemRoute(action);
  return (request: Request) => handler(request);
}
