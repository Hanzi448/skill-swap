import { expect, test } from "@playwright/test";

test("uploads, replaces and removes a profile image", async ({ page }, testInfo) => {
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOoaDrxHwAF+gLCs4K+kgAAAABJRU5ErkJggg==", "base64");
  const imageUrl = "https://res.cloudinary.com/demo/image/upload/skill-swap/test-image";
  let uploads = 0, removed = false;
  await page.route("https://res.cloudinary.com/**", (route) => route.fulfill({ body: pixel, contentType: "image/png" }));
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me/avatar") {
      if (request.method() === "PUT") { uploads++; return route.fulfill({ json: { data: { imageUrl } } }); }
      if (request.method() === "DELETE") { removed = true; return route.fulfill({ json: { data: { imageUrl: null } } }); }
    }
    if (path === "/api/v1/me") return route.fulfill({ json: { data: { name: "Alex", email: "alex@example.invalid", bio: null, timezone: "UTC", location: null, remoteOk: true, onsiteOk: false, verifiedAt: "2026-01-01T00:00:00Z", avatarUrl: null } } });
    if (path === "/api/v1/me/availability") return route.fulfill({ json: { data: [] } });
    if (["/api/v1/me/portfolio", "/api/v1/me/skills", "/api/v1/skills", "/api/v1/categories"].includes(path)) return route.fulfill({ json: { data: [], meta: { total: 0 } } });
    return route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/profile");
  const section = page.getByRole("region", { name: "Profile photo" });
  await section.getByLabel("Profile photo").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: pixel });
  await section.getByRole("button", { name: "Upload image" }).click();
  await expect(section.getByRole("status")).toHaveText("Image saved.");
  await expect(section.getByRole("img", { name: "Profile photo" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("profile-image-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("profile-image-desktop-dark.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await section.getByLabel("Profile photo").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: pixel });
  await section.getByRole("button", { name: "Replace image" }).click();
  await expect.poll(() => uploads).toBe(2);
  page.once("dialog", (dialog) => dialog.accept());
  await section.getByRole("button", { name: "Remove image" }).click();
  await expect(section.getByRole("status")).toHaveText("Image removed and queued for deletion.");
  expect(removed).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
