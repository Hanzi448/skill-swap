import { expect, test } from "@playwright/test";

test("explains a match and applies optional filters on a narrow screen", async ({ page }, testInfo) => {
  let filtered = "";
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/matches/person") return route.fulfill({ json: { data: {
      member: { id: "person", name: "Alex" }, score: 85,
      skill: { score: 100, weight: 0.7, viewerWants: { wantedCount: 1, coverage: 1, shared: [{ id: "skill", name: "Design", wantedProficiency: "BEGINNER", offeredProficiency: "ADVANCED" }] }, candidateWants: { wantedCount: 1, coverage: 1, shared: [{ id: "skill2", name: "Writing", wantedProficiency: "BEGINNER", offeredProficiency: "INTERMEDIATE" }] } },
      availability: { score: 50, weight: 0.3, sharedMinutes: 60, unionMinutes: 120, horizonStart: "2026-12-14T00:00:00Z", horizonEnd: "2026-12-21T00:00:00Z", sharedSlots: [{ start: "2026-12-14T10:00:00Z", end: "2026-12-14T11:00:00Z" }] },
    } } });
    if (url.pathname === "/api/v1/matches") {
      filtered = `${url.searchParams.get("mode") ?? ""}:${url.searchParams.get("location") ?? ""}`;
      return route.fulfill({ json: { data: [{ member: { id: "person", name: "Alex", location: "Lahore", remoteOk: true, onsiteOk: false }, score: 85 }], meta: { page: 1, limit: 10, total: 1 } } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/matches");
  await expect(page.getByRole("heading", { name: "Matches", exact: true })).toBeVisible();
  await expect(page.getByText("85%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Explain score" }).click();
  await expect(page.getByText("60 shared minutes", { exact: false })).toBeVisible();
  await expect(page.getByText("Design: wanted at beginner, offered at advanced")).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("mobile-dark.png"), fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: testInfo.outputPath("mobile-light.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: testInfo.outputPath("desktop-light.png"), fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("desktop-dark.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 360, height: 900 });
  await page.getByLabel("Delivery").selectOption("REMOTE");
  await page.getByLabel("Location").fill("Lahore");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect.poll(() => filtered).toBe("REMOTE:Lahore");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
