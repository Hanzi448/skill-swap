import { config as loadEnv } from "dotenv";
import { describe, expect, it } from "vitest";
import { cloudinaryConfig, createCloudinaryClient } from "../../src/lib/server/media/cloudinary";

// Explicit opt-in only: this test creates and then deletes one Cloudinary image.
describe.skipIf(process.env.CLOUDINARY_LIVE_TEST !== "1")("isolated Cloudinary smoke test", () => {
  it("uploads, serves and deletes one synthetic image", async () => {
    loadEnv({ path: ".env.local", quiet: true });
    const config = cloudinaryConfig(process.env);
    if (!config) throw new Error("Cloudinary configuration is incomplete.");

    const client = createCloudinaryClient(config);
    // A single transparent pixel, not user data.
    const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=", "base64");
    const uploaded = await client.upload(image);
    if (!uploaded.publicId) throw new Error("The test image was rejected locally.");
    const publicId = uploaded.publicId;
    let delivered = false;
    let removed = false;
    try {
      if (uploaded.ok) {
        const url = `https://res.cloudinary.com/${config.cloudName}/image/upload/${publicId}`;
        delivered = (await fetch(url, { signal: AbortSignal.timeout(15000) })).ok;
      }
    } finally {
      removed = await client.destroy(publicId);
    }
    expect(uploaded.ok, `Cloudinary did not confirm the upload; inspect the test environment for a possible orphan: ${publicId}`).toBe(true);
    expect(delivered, "Cloudinary did not serve the uploaded image.").toBe(true);
    expect(removed, `Cloudinary did not confirm cleanup of the test asset: ${publicId}`).toBe(true);
  }, 60000);
});
