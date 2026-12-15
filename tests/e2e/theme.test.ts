import { expect, test } from "@playwright/test";

test("theme preference persists and system follows the browser", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const theme = page.getByLabel("Theme");
  await expect(theme).toHaveValue("system");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(11, 16, 32)");
  await theme.selectOption("light");
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  await page.reload();
  await expect(theme).toHaveValue("light");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(248, 250, 252)");
  await theme.selectOption("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  await expect(page.getByLabel("Theme")).toHaveValue("dark");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(11, 16, 32)");
  await page.getByLabel("Theme").selectOption("system");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(248, 250, 252)");
});
