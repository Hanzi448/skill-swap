import { expect, test } from "@playwright/test";

test("creates a proposal and counters a received offer on a narrow screen", async ({ page }, testInfo) => {
  const actor = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002";
  const skillA = "00000000-0000-4000-8000-000000000003", skillB = "00000000-0000-4000-8000-000000000004";
  let created: Record<string, unknown> | undefined, countered: Record<string, unknown> | undefined;
  const proposal = { id: "00000000-0000-4000-8000-000000000005", memberA: { id: other, name: "Alex" }, memberB: { id: actor, name: "Sam" }, status: "PENDING", currentRevisionId: "00000000-0000-4000-8000-000000000006", expiresAt: "2027-01-01T00:00:00Z", session: null, revisions: [{ id: "00000000-0000-4000-8000-000000000006", sequence: 1, authorId: other, scope: "Practice together", durationMinutes: 60, mode: "REMOTE", createdAt: "2026-12-15T00:00:00Z", offeredSkill: { id: skillA, name: "Design" }, requestedSkill: { id: skillB, name: "Writing" } }] };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/v1/me") return route.fulfill({ json: { data: { id: actor } } });
    if (url.pathname === "/api/v1/skills") return route.fulfill({ json: { data: [{ id: skillA, name: "Design" }, { id: skillB, name: "Writing" }], meta: { page: 1, limit: 100, total: 2 } } });
    if (url.pathname === `/api/v1/members/${other}`) return route.fulfill({ json: { data: { id: other, name: "Alex" } } });
    if (url.pathname.endsWith("/actions")) { countered = request.postDataJSON(); return route.fulfill({ json: { data: proposal } }); }
    if (url.pathname === "/api/v1/proposals" && request.method() === "POST") { created = request.postDataJSON(); return route.fulfill({ status: 201, json: { data: proposal } }); }
    if (url.pathname === "/api/v1/proposals") return route.fulfill({ json: { data: [proposal], meta: { page: 1, limit: 10, total: 1 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/proposals?recipient=${other}`);
  await expect(page.getByRole("heading", { name: "Propose an exchange with Alex" })).toBeVisible();
  const form = page.locator("form").first();
  await form.getByLabel("Your offered skill").selectOption(skillA);
  await form.getByLabel("Your requested skill").selectOption(skillB);
  await form.getByLabel("What will you exchange?").fill("Trade design for writing");
  await form.getByRole("button", { name: "Send proposal" }).click();
  await expect.poll(() => created?.recipientId).toBe(other);
  await expect(page.getByRole("status").filter({ hasText: "Proposal sent" })).toBeVisible();
  await page.getByText("Terms and history (1)").click();
  await expect(page.getByText("Alex offered Design and requested Writing.")).toBeVisible();
  await page.getByRole("button", { name: "Counter", exact: true }).click();
  const counterForm = page.locator("form").last();
  await expect(counterForm.getByLabel("Your offered skill")).toHaveValue(skillB);
  await counterForm.getByLabel("What will you exchange?").fill("A different scope");
  await counterForm.getByRole("button", { name: "Send counteroffer" }).click();
  await expect.poll(() => countered?.action).toBe("COUNTER");
  expect((countered?.terms as { offeredSkillId: string }).offeredSkillId).toBe(skillB);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("mobile-dark.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: testInfo.outputPath("desktop-light.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("distinguishes an unavailable inbox from an empty inbox and a successful send", async ({ page }) => {
  const actor = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", skill = "00000000-0000-4000-8000-000000000003";
  let sent = false;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/v1/me") return route.fulfill({ json: { data: { id: actor } } });
    if (url.pathname === "/api/v1/skills") return route.fulfill({ json: { data: [{ id: skill, name: "Design" }], meta: { page: 1, limit: 100, total: 1 } } });
    if (url.pathname === `/api/v1/members/${other}`) return route.fulfill({ json: { data: { id: other, name: "Alex" } } });
    if (url.pathname === "/api/v1/proposals" && request.method() === "POST") { sent = true; return route.fulfill({ status: 201, json: { data: {} } }); }
    if (url.pathname === "/api/v1/proposals") return route.fulfill({ status: 500, json: { error: { message: "Unavailable" } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.goto(`/proposals?recipient=${other}`);
  await expect(page.getByText("Proposals could not be loaded. Please try again.")).toBeVisible();
  await expect(page.getByText("No proposals yet.")).toHaveCount(0);
  await page.getByLabel("Your offered skill").selectOption(skill);
  await page.getByLabel("Your requested skill").selectOption(skill);
  await page.getByLabel("What will you exchange?").fill("Exchange design skills");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await expect.poll(() => sent).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: "Proposal sent. The list could not be refreshed" })).toBeVisible();
});
