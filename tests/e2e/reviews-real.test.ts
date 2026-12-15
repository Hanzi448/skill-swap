import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("publishes reviews after both real participants submit", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL !== "1", "Run with the isolated server and SKILLSWAP_E2E_REAL=1.");
  test.setTimeout(180000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "create-completed"], { encoding: "utf8" })) as { memberIds: string[]; sessionId: string; tokens: string[] };
  try {
    const signIn = async (token: string) => context.addCookies([{ name: "ss_access", value: token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    await signIn(fixture.tokens[0]);
    await page.goto(`/sessions?session=${fixture.sessionId}`);
    await page.getByRole("button", { name: "Your review" }).click();
    await page.getByLabel("Rating").selectOption("5");
    await page.getByLabel("Comment (optional)").fill("A helpful exchange.");
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Review saved.")).toBeVisible();
    await page.goto(`/members/${fixture.memberIds[1]}`);
    await expect(page.getByText("No published reviews yet.")).toBeVisible({ timeout: 30000 });
    await signIn(fixture.tokens[1]);
    await page.goto(`/sessions?session=${fixture.sessionId}`);
    await page.getByRole("button", { name: "Your review" }).click();
    await page.getByLabel("Rating").selectOption("4");
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Review saved.")).toBeVisible();
    await page.goto(`/members/${fixture.memberIds[1]}`);
    await expect(page.getByText("5.0 out of 5 · 1 review")).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("A helpful exchange.")).toBeVisible();
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
