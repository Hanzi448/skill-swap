import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("matches real isolated database profiles in the browser", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL !== "1", "Run with the isolated matching server and SKILLSWAP_E2E_REAL=1.");
  test.setTimeout(60_000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-matching-fixtures.mjs", "create"], { encoding: "utf8" })) as { suffix: string; access: string; memberIds: string[]; categoryId: string };
  try {
    await context.addCookies([{ name: "ss_access", value: fixture.access, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    await page.goto("/matches");
    await page.getByLabel("Location").fill(fixture.suffix);
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByRole("link", { name: "Match candidate" })).toBeVisible();
    await expect(page.getByText("35%", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Explain score" }).click();
    await expect(page.getByText("Browser practice: wanted at beginner, offered at advanced")).toBeVisible({ timeout: 20_000 });
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-matching-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
