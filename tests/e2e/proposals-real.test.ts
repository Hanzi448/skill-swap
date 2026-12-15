import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("persists proposal negotiation between two members", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL !== "1", "Run with the isolated server and SKILLSWAP_E2E_REAL=1.");
  test.setTimeout(60_000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-proposal-fixtures.mjs", "create"], { encoding: "utf8" })) as { memberIds: string[]; skillId: string; tokens: string[] };
  try {
    const signIn = async (token: string) => context.addCookies([{ name: "ss_access", value: token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    await signIn(fixture.tokens[0]);
    await page.goto(`/proposals?recipient=${fixture.memberIds[1]}`);
    await page.getByLabel("Your offered skill").selectOption(fixture.skillId);
    await page.getByLabel("Your requested skill").selectOption(fixture.skillId);
    await page.getByLabel("What will you exchange?").fill("A persisted browser proposal");
    await page.getByRole("button", { name: "Send proposal" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Proposal sent" })).toBeVisible();
    await signIn(fixture.tokens[1]);
    await page.goto("/proposals");
    await page.getByText("Terms and history (1)").click();
    await expect(page.getByText("A persisted browser proposal").first()).toBeVisible();
    await page.getByRole("button", { name: "Counter", exact: true }).click();
    await page.getByLabel("What will you exchange?").fill("A persisted counteroffer");
    await page.getByRole("button", { name: "Send counteroffer" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Proposal updated" })).toBeVisible({ timeout: 20_000 });
    await signIn(fixture.tokens[0]);
    await page.goto("/proposals");
    await page.getByText("Terms and history (2)").click();
    await expect(page.getByText("A persisted counteroffer").first()).toBeVisible();
    await page.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(page.getByText("Status: accepted")).toBeVisible();
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-proposal-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
