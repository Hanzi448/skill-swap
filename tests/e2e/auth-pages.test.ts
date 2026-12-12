import { expect, test } from "@playwright/test";

const token = "a".repeat(43);

test("verification uses the fragment only after the user confirms", async ({ page }) => {
  let calls = 0;
  let posted: unknown;
  await page.route("**/api/v1/auth/verify", async (route) => {
    calls++;
    posted = route.request().postDataJSON();
    await route.fulfill({ status: 200, json: { data: { message: "Request completed." } } });
  });
  await page.goto(`/verify-email#token=${token}`);
  await expect(page.getByRole("heading", { name: "Verify your email" })).toBeVisible();
  expect(calls).toBe(0);
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByRole("status")).toContainText("Your email has been verified");
  expect(posted).toEqual({ token });
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
});

test("password reset preserves input on failure and offers recovery", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/v1/auth/reset-password", async (route) => {
    calls++;
    await route.fulfill({ status: 400, json: { error: { code: "INVALID_TOKEN", message: "Invalid token." } } });
  });
  await page.goto(`/reset-password#token=${token}`);
  await page.getByLabel("New password", { exact: true }).fill("correct password");
  await page.getByLabel("Confirm password").fill("different password");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "passwords do not match" })).toBeVisible();
  expect(calls).toBe(0);
  await page.getByLabel("Confirm password").fill("correct password");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "invalid or has expired" })).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toHaveValue("correct password");
  await expect(page.getByRole("link", { name: "Get a new link" })).toHaveAttribute("href", "/forgot-password");
  expect(new URL(page.url()).hash).toBe("");
});

test("registration explains a name that the server would reject", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/v1/auth/register", async (route) => { calls++; await route.fulfill({ status: 200, json: { data: {} } }); });
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("   ");
  await page.getByLabel("Email address").fill("test@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("valid password");
  await page.getByLabel("Confirm password").fill("valid password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter your name" })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect(calls).toBe(0);
});

for (const width of [360, 768, 1440]) {
  test(`authentication screens fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/login", "/register", "/verify-email", "/reset-password", "/forgot-password", "/resend-verification"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });
}
