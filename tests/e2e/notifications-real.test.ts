import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("persists a review notification, read state and preference for the recipient", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL !== "1", "Run with the isolated server and SKILLSWAP_E2E_REAL=1.");
  test.setTimeout(180000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "create-completed"], { encoding: "utf8" })) as { sessionId: string; tokens: string[] };
  try {
    const signIn = async (token: string) => context.addCookies([{ name: "ss_access", value: token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    await signIn(fixture.tokens[0]);
    await page.goto(`/sessions?session=${fixture.sessionId}`);
    await page.getByRole("button", { name: "Your review" }).click();
    await page.getByLabel("Rating").selectOption("5");
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Review saved.")).toBeVisible();
    await signIn(fixture.tokens[1]);
    await page.goto("/notifications");
    await expect(page.getByText("Your exchange partner submitted a review.")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Mark read: Your exchange partner submitted a review." }).click();
    await expect(page.getByRole("button", { name: "Mark unread: Your exchange partner submitted a review." })).toBeVisible();
    await page.getByLabel("Review emails").uncheck();
    await expect(page.getByRole("status").filter({ hasText: "Email preference saved." })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Mark unread: Your exchange partner submitted a review." })).toBeVisible();
    await expect(page.getByLabel("Review emails")).not.toBeChecked();
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
