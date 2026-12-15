import { expect, test } from "@playwright/test";

test("proposes and confirms a session, then requests a new time", async ({ page }, testInfo) => {
  const actor = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", proposalId = "00000000-0000-4000-8000-000000000003", sessionId = "00000000-0000-4000-8000-000000000004", revision = "00000000-0000-4000-8000-000000000005";
  const proposal = { id: proposalId, status: "ACCEPTED", memberA: { id: actor, name: "Sam" }, memberB: { id: other, name: "Alex" }, currentRevisionId: revision, session: null, revisions: [{ id: revision, durationMinutes: 60, mode: "REMOTE" }] };
  let session: Record<string, unknown> | null = null;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me") return route.fulfill({ json: { data: { id: actor } } });
    if (path === `/api/v1/proposals/${proposalId}`) return route.fulfill({ json: { data: proposal } });
    if (path === "/api/v1/sessions" && request.method() === "POST") {
      const input = request.postDataJSON();
      session = { id: sessionId, memberA: proposal.memberA, memberB: proposal.memberB, startAt: input.startAt, endAt: new Date(new Date(input.startAt).getTime() + 3600000).toISOString(), mode: "REMOTE", meetingLink: input.meetingLink, location: null, proposedById: other, status: "PENDING_CONFIRMATION", confirmedAAt: null, confirmedBAt: null, version: 1, reschedules: [] };
      return route.fulfill({ status: 201, json: { data: session } });
    }
    if (path === `/api/v1/sessions/${sessionId}/actions` && session) { session = { ...session, status: "CONFIRMED", version: 2 }; return route.fulfill({ json: { data: session } }); }
    if (path === `/api/v1/sessions/${sessionId}/reschedules` && session) { const input = request.postDataJSON(); session = { ...session, reschedules: [{ id: revision, proposedById: actor, startAt: input.startAt, endAt: new Date(new Date(input.startAt).getTime() + 3600000).toISOString(), meetingLink: input.meetingLink, location: null, status: "PENDING" }] }; return route.fulfill({ status: 201, json: { data: session } }); }
    if (path === "/api/v1/sessions") return route.fulfill({ json: { data: session ? [session] : [], meta: { page: 1, limit: 20, total: session ? 1 : 0 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/sessions?proposal=${proposalId}`);
  await expect(page.getByRole("heading", { name: "Propose a session" })).toBeVisible();
  await page.getByLabel("Start date and time").fill("2030-01-07T10:00");
  await page.getByLabel("Meeting link").fill("https://example.invalid/meeting");
  await page.getByRole("button", { name: "Propose time" }).click();
  await expect(page.getByText("Session time proposed.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Session with Alex" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm session" }).click();
  await expect(page.getByText("Status: confirmed")).toBeVisible();
  await page.getByRole("button", { name: "Request a new time" }).click();
  await page.getByLabel("Start date and time").fill("2030-01-08T10:00");
  await page.getByLabel("Meeting link").fill("https://example.invalid/new");
  await page.getByRole("button", { name: "Propose time" }).click();
  await expect(page.getByText(/current booking stays in place/)).toBeVisible();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.getByRole("button", { name: "Month", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("mobile-dark.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: testInfo.outputPath("desktop-light.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("keeps a linked session visible outside the current page and shows errors beside its form", async ({ page }, testInfo) => {
  const actor = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", id = "00000000-0000-4000-8000-000000000004";
  const session = { id, memberA: { id: actor, name: "Sam" }, memberB: { id: other, name: "Alex" }, startAt: "2030-01-07T10:00:00.000Z", endAt: "2030-01-07T11:00:00.000Z", mode: "REMOTE", meetingLink: "https://example.invalid/meeting", location: null, proposedById: other, status: "CONFIRMED", confirmedAAt: null, confirmedBAt: null, version: 2, reschedules: [] };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/me") return route.fulfill({ json: { data: { id: actor } } });
    if (path === `/api/v1/sessions/${id}`) return route.fulfill({ json: { data: session } });
    if (path === `/api/v1/sessions/${id}/reschedules`) return route.fulfill({ status: 409, json: { error: { message: "The time overlaps a confirmed session." } } });
    if (path === "/api/v1/sessions") return route.fulfill({ json: { data: Array.from({ length: 20 }, (_, index) => ({ ...session, id: `other-${index}` })), meta: { page: 1, limit: 20, total: 21 } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto(`/sessions?session=${id}`);
  const selected = page.locator("section").filter({ has: page.getByRole("heading", { name: "Selected session" }) });
  await expect(selected.getByRole("heading", { name: "Session with Alex" })).toBeVisible();
  await selected.getByRole("button", { name: "Request a new time" }).click();
  await selected.getByLabel("Start date and time").fill("2030-01-08T10:00");
  await selected.getByLabel("Meeting link").fill("https://example.invalid/new");
  await selected.getByRole("button", { name: "Propose time" }).click();
  await expect(selected.getByRole("alert")).toHaveText("The time overlaps a confirmed session.");
  await expect(selected.getByLabel("Meeting link")).toHaveValue("https://example.invalid/new");
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await selected.getByRole("alert").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("selected-mobile.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await selected.getByRole("alert").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("selected-desktop.png") });
});
