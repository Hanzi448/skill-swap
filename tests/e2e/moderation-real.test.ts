import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";

test("persists reporting, suspension, appeal and manual reactivation", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL_MODERATION !== "1", "Run with the isolated database server and signed local proxy headers.");
  test.setTimeout(180_000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-moderation-fixtures.mjs", "create"], { encoding: "utf8" })) as { suffix: string; memberIds: string[]; postId: string; tokens: string[] };
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route("**/api/v1/appeals/login", async (route) => {
    const timestamp = String(Date.now()), ip = "127.0.0.1", path = "/api/v1/appeals/login";
    const signature = createHmac("sha256", "synthetic local proxy secret at least 32 bytes").update(JSON.stringify(["POST", path, ip, timestamp])).digest("hex");
    await route.continue({ headers: { ...route.request().headers(), "x-skillswap-dev-ip": ip, "x-skillswap-dev-time": timestamp, "x-skillswap-dev-signature": signature } });
  });
  const signIn = async (token: string) => context.addCookies([{ name: "ss_access", value: token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
  try {
    await signIn(fixture.tokens[2]); await page.goto(`/posts/${fixture.postId}`);
    await page.getByRole("button", { name: "Report post" }).click(); await page.getByLabel("Reason").selectOption("SPAM"); await page.getByLabel("Details").fill("Repeated promotion"); await page.getByRole("button", { name: "Submit report" }).click();
    await expect(page.getByText("Report submitted for review.")).toBeVisible({ timeout: 30_000 });
    await signIn(fixture.tokens[0]); await page.goto("/admin"); await page.getByRole("button", { name: "Reports", exact: true }).click();
    const report = page.locator("li").filter({ hasText: "Repeated promotion" }); await expect(report).toBeVisible();
    await report.getByLabel("Report decision reason").fill("Reviewed"); await report.getByRole("button", { name: "Resolve report" }).click(); await expect(report.getByText("spam · resolved")).toBeVisible();
    await page.getByRole("button", { name: "Members", exact: true }).click();
    const target = page.locator("li").filter({ hasText: fixture.memberIds[1] }); await expect(target).toBeVisible();
    await target.getByLabel("Reason").fill("Policy review"); await target.getByRole("button", { name: "Suspend", exact: true }).click(); await expect(target.getByRole("button", { name: "Reactivate", exact: true })).toBeVisible();
    await context.clearCookies(); await page.goto("/appeals");
    await page.getByLabel("Email address").fill(`moderation-browser-target-${fixture.suffix}@example.invalid`); await page.getByLabel("Password").fill("synthetic-test-password"); await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("combobox", { name: "Suspension" }).selectOption({ index: 1 }); await page.getByLabel("Why are you appealing?").fill("Please reconsider"); await page.getByRole("button", { name: "Submit appeal" }).click();
    await expect(page.getByText("Appeal submitted for administrator review.")).toBeVisible();
    await signIn(fixture.tokens[0]); await page.goto("/admin"); await page.getByRole("button", { name: "Reports", exact: true }).click();
    const appeal = page.locator("li").filter({ hasText: "Please reconsider" }); await expect(appeal).toContainText(fixture.memberIds[1]);
    await appeal.getByLabel("Reactivation reason").fill("Appeal accepted"); await appeal.getByRole("button", { name: "Reactivate this member" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Action completed." })).toBeVisible();
    await page.goto("/appeals"); await expect(page.getByRole("heading", { name: "Sign in for appeal access" })).toBeVisible();
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-moderation-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
