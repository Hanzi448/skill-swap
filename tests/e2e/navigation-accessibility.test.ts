import { expect, test } from "@playwright/test";

for (const width of [360, 641, 768, 900, 1440]) {
  test(`navigation remains usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/api/v1/**", (route) => route.fulfill({ status: 401, json: { error: { message: "Sign in required" } } }));
    await page.goto("/marketplace");
    await expect(page.getByRole("heading", { name: "Marketplace" })).toBeVisible();
    await expect(page.locator(".wordmark")).toHaveAccessibleName("SkillSwap home");
    await expect(page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Sign in" })).toBeVisible();
    const bounds = await page.locator(".site-header a").evaluateAll((links) => links.map((link) => {
      const rect = link.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: window.innerWidth };
    }));
    for (const link of bounds) {
      expect(link.left).toBeGreaterThanOrEqual(0);
      expect(link.right).toBeLessThanOrEqual(link.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
