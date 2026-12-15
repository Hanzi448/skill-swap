import { expect, test } from "@playwright/test";

test("submits and edits a review and displays published profile ratings", async ({ page }, testInfo) => {
  const actor = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", id = "00000000-0000-4000-8000-000000000003", reviewId = "00000000-0000-4000-8000-000000000004";
  const timestamp = new Date().toISOString();
  const session = { id, memberA: { id: actor, name: "Sam" }, memberB: { id: other, name: "Alex" }, startAt: timestamp, endAt: timestamp, mode: "REMOTE", meetingLink: "https://example.invalid/meeting", location: null, proposedById: actor, status: "COMPLETED", confirmedAAt: timestamp, confirmedBAt: timestamp, version: 4, reschedules: [] };
  let review: { id: string; rating: number; comment: string | null; createdAt: string } | null = null;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/me") return route.fulfill({ json: { data: { id: actor } } });
    if (path === `/api/v1/sessions/${id}`) return route.fulfill({ json: { data: session } });
    if (path === "/api/v1/sessions") return route.fulfill({ json: { data: [session], meta: { page: 1, limit: 20, total: 1 } } });
    if (path === `/api/v1/sessions/${id}/reviews` && request.method() === "GET") return route.fulfill({ json: { data: { status: "COMPLETED", completedAt: timestamp, review, canSubmit: !review, canEdit: !!review } } });
    if (path === `/api/v1/sessions/${id}/reviews` || path === `/api/v1/reviews/${reviewId}`) { review = { id: reviewId, ...request.postDataJSON(), createdAt: timestamp }; return route.fulfill({ json: { data: review } }); }
    if (path === `/api/v1/members/${other}`) return route.fulfill({ json: { data: { id: other, name: "Alex", bio: null, location: null, remoteOk: true, onsiteOk: false, skills: [], portfolio: [] }, meta: { skills: { page: 1, limit: 20, total: 0 }, portfolio: { page: 1, limit: 20, total: 0 } } } });
    if (path === `/api/v1/members/${other}/reviews`) return route.fulfill({ json: { data: review ? [{ ...review, reviewer: { id: actor, name: "Sam" } }] : [], meta: { page: 1, limit: 20, total: review ? 1 : 0, averageRating: review?.rating ?? null } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/sessions?session=${id}`);
  await page.getByRole("button", { name: "Your review" }).click();
  await page.getByLabel("Rating").selectOption("5");
  await page.getByLabel("Comment (optional)").fill("A helpful exchange.");
  await page.getByRole("button", { name: "Submit review" }).click();
  await expect(page.getByText("Review saved.")).toBeVisible();
  await page.getByLabel("Rating").selectOption("4");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => review?.rating).toBe(4);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("review-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`/members/${other}`);
  await expect(page.getByText("4.0 out of 5 · 1 review")).toBeVisible();
  await expect(page.getByText("A helpful exchange.")).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("review-desktop.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
