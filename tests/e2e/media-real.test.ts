import { execFileSync } from "node:child_process";
import { expect, test, type Locator } from "@playwright/test";

test("persists and removes profile, portfolio and post images through Cloudinary", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL_MEDIA !== "1", "Requires the isolated test database and an approved Cloudinary test environment.");
  test.setTimeout(180_000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-media-fixtures.mjs", "create"], { encoding: "utf8" })) as { memberId: string; postId: string; token: string };
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOoaDrxHwAF+gLCs4K+kgAAAABJRU5ErkJggg==", "base64");
  const upload = async (scope: Locator, label: string) => {
    await scope.getByLabel(label).setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: pixel });
    await scope.getByRole("button", { name: "Upload image" }).click();
    await expect(scope.getByRole("status")).toHaveText("Image saved.", { timeout: 30_000 });
  };
  const remove = async (scope: Locator) => {
    page.once("dialog", (dialog) => dialog.accept());
    await scope.getByRole("button", { name: "Remove image" }).click();
    await expect(scope.getByRole("status")).toHaveText("Image removed and queued for deletion.", { timeout: 30_000 });
  };
  try {
    await context.addCookies([{ name: "ss_access", value: fixture.token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    await page.goto("/profile");
    const avatar = page.getByRole("region", { name: "Profile photo" });
    const portfolio = page.getByRole("region", { name: "Portfolio links" }).locator("li").filter({ hasText: "Media test portfolio" });
    await upload(avatar, "Profile photo");
    await avatar.getByLabel("Profile photo").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: pixel });
    await avatar.getByRole("button", { name: "Replace image" }).click();
    await expect(avatar.getByRole("status")).toHaveText("Image saved. The previous image is queued for deletion.", { timeout: 30_000 });
    await upload(portfolio, "Image for Media test portfolio");
    await page.goto(`/members/${fixture.memberId}`);
    await expect(page.getByRole("img", { name: "Photo of Media Test" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("img", { name: "Image for Media test portfolio" })).toBeVisible();
    await page.goto("/marketplace");
    const post = page.getByRole("heading", { name: "My posts" }).locator("..").locator("li").filter({ hasText: "Media test post" });
    await upload(post, "Image for Media test post");
    await page.goto(`/posts/${fixture.postId}`);
    await expect(page.getByRole("img", { name: "Image for Media test post" })).toBeVisible({ timeout: 30_000 });
    await page.goto("/profile");
    await remove(page.getByRole("region", { name: "Profile photo" }));
    await remove(page.getByRole("region", { name: "Portfolio links" }).locator("li").filter({ hasText: "Media test portfolio" }));
    await page.goto("/marketplace");
    await remove(page.getByRole("heading", { name: "My posts" }).locator("..").locator("li").filter({ hasText: "Media test post" }));
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-media-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
