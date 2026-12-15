import "server-only";

import { createHash, randomUUID } from "node:crypto";

type Config = { cloudName: string; apiKey: string; apiSecret: string };
type ImageType = "image/jpeg" | "image/png" | "image/webp";

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function cloudinaryConfig(env: Record<string, string | undefined>): Config | null {
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !/^[a-zA-Z0-9_-]+$/.test(cloudName) || !apiKey || !/^[0-9]+$/.test(apiKey) || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

/** Reject unknown formats before sending data to the provider; the provider decodes the file. */
export function imageType(bytes: Uint8Array): ImageType | null {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

function signature(params: Record<string, string>, secret: string) {
  const value = Object.entries(params).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${key}=${item}`).join("&");
  return createHash("sha1").update(value + secret).digest("hex");
}

/** The caller must separately enforce authorization, ownership and bounded request bodies. */
export function createCloudinaryClient(config: Config, fetcher: typeof fetch = fetch) {
  const base = `https://api.cloudinary.com/v1_1/${config.cloudName}/image`;
  return {
    async upload(bytes: Uint8Array, reservedId = `skill-swap/${randomUUID()}`) {
      const type = imageType(bytes);
      if (!type) return { ok: false as const, reason: "invalid_image" as const };
      if (!/^skill-swap\/[0-9a-f-]{36}$/.test(reservedId)) return { ok: false as const, reason: "invalid_image" as const };
      const publicId = reservedId;
      const params = { allowed_formats: "jpg,png,webp", overwrite: "false", public_id: publicId, timestamp: String(Math.floor(Date.now() / 1000)) };
      const form = new FormData();
      for (const [key, value] of Object.entries(params)) form.set(key, value);
      form.set("api_key", config.apiKey);
      form.set("signature", signature(params, config.apiSecret));
      form.set("file", new Blob([new Uint8Array(bytes)], { type }), "upload");
      try {
        const response = await fetcher(`${base}/upload`, { method: "POST", body: form, signal: AbortSignal.timeout(15000) });
        if (!response.ok) return { ok: false as const, reason: "provider_error" as const, publicId };
        const result: unknown = await response.json();
        if (!result || typeof result !== "object" || !("public_id" in result) || result.public_id !== publicId) return { ok: false as const, reason: "provider_error" as const, publicId };
        return { ok: true as const, publicId };
      } catch { return { ok: false as const, reason: "provider_error" as const, publicId }; }
    },
    async destroy(publicId: string) {
      if (!/^skill-swap\/[0-9a-f-]{36}$/.test(publicId)) return false;
      const params = { invalidate: "true", public_id: publicId, timestamp: String(Math.floor(Date.now() / 1000)) };
      const form = new URLSearchParams({ ...params, api_key: config.apiKey, signature: signature(params, config.apiSecret) });
      try {
        const response = await fetcher(`${base}/destroy`, { method: "POST", body: form, signal: AbortSignal.timeout(15000) });
        if (!response.ok) return false;
        const result: unknown = await response.json();
        return !!result && typeof result === "object" && "result" in result && (result.result === "ok" || result.result === "not found");
      } catch { return false; }
    },
  };
}
