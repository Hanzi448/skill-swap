import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { cloudinaryConfig, createCloudinaryClient, imageType, MAX_IMAGE_BYTES } from "../../src/lib/server/media/cloudinary";

const config = { cloudName: "demo", apiKey: "12345", apiSecret: "test-secret" };
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

describe("Cloudinary transport foundation", () => {
  it("requires a complete server configuration and validates the cloud name", () => {
    expect(cloudinaryConfig({ CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "12345", CLOUDINARY_API_SECRET: "test-secret" })).toEqual(config);
    expect(cloudinaryConfig({ CLOUDINARY_CLOUD_NAME: "example.com/path", CLOUDINARY_API_KEY: "12345", CLOUDINARY_API_SECRET: "secret" })).toBeNull();
    expect(cloudinaryConfig({ CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "12345" })).toBeNull();
  });

  it("rejects unsupported or oversized bytes before upload", async () => {
    expect(imageType(png)).toBe("image/png");
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(imageType(new TextEncoder().encode("RIFF1234WEBP"))).toBe("image/webp");
    expect(imageType(new Uint8Array(MAX_IMAGE_BYTES + 1))).toBeNull();
    const fetcher = vi.fn();
    expect(await createCloudinaryClient(config, fetcher).upload(new TextEncoder().encode("<svg/>"))).toEqual({ ok: false, reason: "invalid_image" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("signs only server-selected parameters and checks the provider's returned ID", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const form = options?.body as FormData;
      const publicId = form.get("public_id");
      const timestamp = form.get("timestamp");
      expect(publicId).toMatch(/^skill-swap\/[0-9a-f-]{36}$/);
      expect(form.get("signature")).toBe(createHash("sha1").update(`allowed_formats=jpg,png,webp&overwrite=false&public_id=${publicId}&timestamp=${timestamp}${config.apiSecret}`).digest("hex"));
      expect(form.get("api_key")).toBe(config.apiKey);
      return Response.json({ public_id: publicId });
    });
    const result = await createCloudinaryClient(config, fetcher).upload(png);
    expect(result.ok).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("fails closed on provider errors and refuses non-application deletion keys", async () => {
    const fetcher = vi.fn(async () => Response.json({ public_id: "unexpected" }));
    const client = createCloudinaryClient(config, fetcher);
    expect(await client.upload(png)).toEqual({ ok: false, reason: "provider_error", publicId: expect.stringMatching(/^skill-swap\/[0-9a-f-]{36}$/) });
    expect(await client.destroy("other/assets")).toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("signs deletion of an application asset and reports provider failure", async () => {
    const publicId = "skill-swap/46f56b65-863a-4ebc-968b-2a3a21427b1a";
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const form = options?.body as URLSearchParams;
      expect(form.get("public_id")).toBe(publicId);
      expect(form.get("signature")).toBe(createHash("sha1").update(`invalidate=true&public_id=${publicId}&timestamp=${form.get("timestamp")}${config.apiSecret}`).digest("hex"));
      return Response.json({ result: "ok" });
    });
    expect(await createCloudinaryClient(config, fetcher).destroy(publicId)).toBe(true);
    expect(await createCloudinaryClient(config, async () => new Response(null, { status: 500 })).destroy(publicId)).toBe(false);
  });
});
