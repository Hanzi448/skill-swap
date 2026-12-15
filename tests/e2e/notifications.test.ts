import { expect, test } from "@playwright/test";

test("reads an update and changes optional email preferences", async ({ page }, testInfo) => {
  const id = "00000000-0000-4000-8000-000000000001";
  let read = false, reminderEmail = true;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me/notification-preferences") {
      if (request.method() === "PATCH") reminderEmail = request.postDataJSON().reminderEmail;
      return route.fulfill({ json: { data: { reminderEmail, reviewEmail: true } } });
    }
    if (path === `/api/v1/notifications/${id}`) { read = request.postDataJSON().read; return route.fulfill({ json: { data: { read } } }); }
    if (path === "/api/v1/notifications") return route.fulfill({ json: { data: [{ id, type: "session.confirmed", message: "Your session was confirmed.", entityId: id, readAt: read ? "2030-01-01T00:00:00.000Z" : null, createdAt: "2030-01-01T00:00:00.000Z" }], meta: { page: 1, limit: 20, total: 1, unread: read ? 0 : 1 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/notifications");
  await expect(page.getByText("Your session was confirmed.")).toBeVisible();
  await page.getByRole("button", { name: "Mark read: Your session was confirmed." }).click();
  await expect(page.getByRole("button", { name: "Mark unread: Your session was confirmed." })).toBeVisible();
  await page.getByLabel("Session reminder emails").uncheck();
  await expect(page.getByLabel("Session reminder emails")).not.toBeChecked();
  await expect(page.getByRole("status")).toContainText("Email preference saved.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("mobile-dark.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("desktop-light.png"), fullPage: true });
});

test("restores the preference when saving fails", async ({ page }) => {
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me/notification-preferences" && request.method() === "GET") return route.fulfill({ json: { data: { reminderEmail: true, reviewEmail: true } } });
    if (path === "/api/v1/me/notification-preferences") return route.fulfill({ status: 500, json: { error: { message: "Could not save preference." } } });
    if (path === "/api/v1/notifications") return route.fulfill({ json: { data: [], meta: { page: 1, limit: 20, total: 0, unread: 0 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.goto("/notifications");
  await page.getByLabel("Session reminder emails").click();
  await expect(page.getByRole("alert").filter({ hasText: "Could not save preference." })).toBeVisible();
  await expect(page.getByLabel("Session reminder emails")).toBeChecked();
});

test("retries a failed preferences load and a failed page change", async ({ page }) => {
  let preferenceAttempts = 0, pageTwoAttempts = 0;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/v1/me/notification-preferences") {
      if (++preferenceAttempts === 1) return route.fulfill({ status: 500, json: { error: { message: "Preferences unavailable." } } });
      return route.fulfill({ json: { data: { reminderEmail: true, reviewEmail: true } } });
    }
    if (url.pathname === "/api/v1/notifications") {
      const second = url.searchParams.get("page") === "2";
      if (second && ++pageTwoAttempts === 1) return route.fulfill({ status: 500, json: { error: { message: "Page unavailable." } } });
      return route.fulfill({ json: { data: [{ id: "00000000-0000-4000-8000-000000000001", type: "proposal.created", message: second ? "Second page" : "First page", entityId: null, readAt: null, createdAt: "2030-01-01T00:00:00.000Z" }], meta: { page: second ? 2 : 1, limit: 20, total: 21, unread: 1 } } });
    }
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.goto("/notifications");
  const preferences = page.locator("section").filter({ has: page.getByRole("heading", { name: "Email preferences" }) });
  await expect(preferences.getByText("Preferences unavailable.")).toBeVisible();
  await preferences.getByRole("button", { name: "Try again" }).click();
  await expect(preferences.getByLabel("Review emails")).toBeChecked();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page unavailable.")).toBeVisible();
  await expect(page.getByText("First page")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Second page")).toBeVisible();
});

test("keeps pagination disabled while a notification change is saving", async ({ page }) => {
  const id = "00000000-0000-4000-8000-000000000001";
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me/notification-preferences") return route.fulfill({ json: { data: { reminderEmail: true, reviewEmail: true } } });
    if (path === `/api/v1/notifications/${id}`) { await new Promise((resolve) => setTimeout(resolve, 1000)); return route.fulfill({ json: { data: { read: true } } }); }
    if (path === "/api/v1/notifications") return route.fulfill({ json: { data: [{ id, type: "proposal.created", message: "Proposal received", entityId: null, readAt: null, createdAt: "2030-01-01T00:00:00.000Z" }], meta: { page: 1, limit: 20, total: 21, unread: 1 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.goto("/notifications");
  await page.getByRole("button", { name: "Mark read: Proposal received" }).click();
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Marked as read." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next page" })).toBeEnabled();
});
