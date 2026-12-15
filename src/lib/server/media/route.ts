import "server-only";
import { db } from "../db";
import { cloudinaryConfig, createCloudinaryClient } from "./cloudinary";
import { createMediaHandler } from "./handler";

export function mediaRoute(kind: Parameters<typeof createMediaHandler>[0]) {
  const config = cloudinaryConfig(process.env);
  return createMediaHandler(kind, {
    db, secret: process.env.JWT_SECRET ?? "", appUrl: process.env.APP_URL ?? "",
    provider: config ? createCloudinaryClient(config) : null,
    cloudName: config?.cloudName ?? null,
  });
}
