import { expect, test } from "@playwright/test";

test("page titles identify the current route after navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("SkillSwap");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveTitle("Sign in | SkillSwap");
  await page.goto("/marketplace");
  await expect(page).toHaveTitle("Marketplace | SkillSwap");
  await page.goto("/members/00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveTitle("Member profile | SkillSwap");
});
