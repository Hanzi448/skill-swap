import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test.use({ timezoneId: "UTC" });
test("schedules and reschedules between real members in the isolated database", async ({ page, context }) => {
  test.skip(process.env.SKILLSWAP_E2E_REAL !== "1", "Run with the isolated server and SKILLSWAP_E2E_REAL=1.");
  test.setTimeout(90000);
  const fixture = JSON.parse(execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "create"], { encoding: "utf8" })) as { memberIds: string[]; proposalId: string; tokens: string[] };
  try {
    const signIn = async (token: string) => context.addCookies([{ name: "ss_access", value: token, url: "http://127.0.0.1:3217", httpOnly: true, sameSite: "Lax" }]);
    const tomorrow = new Date(Date.now() + 86400000); tomorrow.setUTCSeconds(0, 0);
    const later = new Date(tomorrow.getTime() + 86400000);
    await signIn(fixture.tokens[0]);
    await page.goto(`/sessions?proposal=${fixture.proposalId}`);
    await page.getByLabel("Start date and time").fill(tomorrow.toISOString().slice(0, 16));
    await page.getByLabel("Meeting link").fill("https://example.invalid/meeting");
    const created = page.waitForResponse((response) => response.url().endsWith("/api/v1/sessions") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Propose time" }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { data: session } = await response.json();
    await expect(page.getByText("Session time proposed.")).toBeVisible();
    await signIn(fixture.tokens[1]);
    await page.goto(`/sessions?session=${session.id}`);
    await page.getByRole("button", { name: "Confirm session" }).click();
    await expect(page.getByText("Status: confirmed")).toBeVisible();
    await page.getByRole("button", { name: "Request a new time" }).click();
    await page.getByLabel("Start date and time").fill(later.toISOString().slice(0, 16));
    await page.getByLabel("Meeting link").fill("https://example.invalid/new");
    await page.getByRole("button", { name: "Propose time" }).click();
    await expect(page.getByText(/current booking stays in place/)).toBeVisible();
    await signIn(fixture.tokens[0]);
    await page.goto(`/sessions?session=${session.id}`);
    await page.getByRole("button", { name: "Accept new time" }).click();
    await expect(page.getByText("Reschedule request updated.")).toBeVisible();
    await page.goto(`/sessions?session=${session.id}`);
    await expect(page.getByText("Status: confirmed")).toBeVisible();
    await expect(page.getByText(/New time proposed/)).toHaveCount(0);
  } finally {
    execFileSync(process.execPath, ["scripts/e2e-session-fixtures.mjs", "cleanup"], { input: JSON.stringify(fixture), encoding: "utf8" });
  }
});
