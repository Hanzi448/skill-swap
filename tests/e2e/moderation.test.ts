import { expect, test } from "@playwright/test";

const actionId = "00000000-0000-4000-8000-000000000001";
test("a suspended member signs in and submits an appeal", async ({ page }, testInfo) => {
  let signedIn = false, submitted = false;
  await page.route("**/api/v1/appeals**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith("/login")) { signedIn = true; return route.fulfill({ json: { data: {} } }); }
    if (!signedIn) return route.fulfill({ status: 401, json: { error: { message: "Sign in" } } });
    if (request.method() === "POST") { submitted = request.postDataJSON().actionId === actionId; return route.fulfill({ status: 201, json: { data: {} } }); }
    return route.fulfill({ json: { data: { actions: [{ id: actionId, reason: "Policy review", createdAt: "2030-01-01T00:00:00Z" }], appeals: submitted ? [{ id: "appeal", status: "OPEN", details: "Please reconsider", createdAt: "2030-01-02T00:00:00Z" }] : [] }, meta: { page: 1, limit: 20, actionsTotal: 1, appealsTotal: submitted ? 1 : 0 } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/appeals");
  await page.getByLabel("Email address").fill("member@example.invalid"); await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("combobox", { name: "Suspension" }).selectOption(actionId);
  await page.getByLabel("Why are you appealing?").fill("Please reconsider");
  await page.getByRole("button", { name: "Submit appeal" }).click();
  await expect(page.getByText("Appeal submitted for administrator review.")).toBeVisible();
  await expect(page.getByText("Please reconsider")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("appeals-mobile-dark.png"), fullPage: true });
});

test("an administrator reviews and resolves a report", async ({ page }, testInfo) => {
  let resolved = false;
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route("**/api/v1/admin/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/v1/admin/overview") return route.fulfill({ json: { data: { members: 2, activeMembers: 2, suspendedMembers: 0, openReports: 1, pendingSkills: 0, openPosts: 1 } } });
    if (path.endsWith("/actions")) { resolved = request.postDataJSON().action === "RESOLVE"; return route.fulfill({ json: { data: {} } }); }
    if (path === "/api/v1/admin/reports") return route.fulfill({ json: { data: [{ id: actionId, reporter: { id: actionId, name: "Alex" }, reason: "SPAM", details: "Repeated promotion", status: resolved ? "RESOLVED" : "OPEN", targetMemberId: null, targetPostId: actionId, targetReviewId: null, targetMember: null, targetPost: { title: "Example post", scope: "Offer", status: "OPEN", member: { id: actionId, name: "Alex", status: "ACTIVE" } }, targetReview: null, appealAction: null, appealTarget: null }], meta: { page: 1, limit: 20, total: 1 } } });
    return route.fulfill({ json: { data: [], meta: { page: 1, limit: 20, total: 0 } } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin"); await expect(page.getByText("1 open reports")).toBeVisible();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(page.getByText("Repeated promotion")).toBeVisible();
  await page.getByLabel("Report decision reason").fill("Reviewed");
  await page.getByRole("button", { name: "Resolve report" }).click();
  await expect(page.getByText("spam · resolved")).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("admin-desktop-light.png"), fullPage: true });
});

test("an expired appeal session returns to sign-in and preserves the draft", async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/v1/appeals**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith("/login")) { signedIn = true; return route.fulfill({ json: { data: {} } }); }
    if (!signedIn || request.method() === "POST") { signedIn = false; return route.fulfill({ status: 401, json: { error: { message: "Expired" } } }); }
    return route.fulfill({ json: { data: { actions: [{ id: actionId, reason: "Policy review", createdAt: "2030-01-01T00:00:00Z" }], appeals: [] }, meta: { page: 1, limit: 20, actionsTotal: 1, appealsTotal: 0 } } });
  });
  await page.goto("/appeals"); await page.getByLabel("Email address").fill("member@example.invalid"); await page.getByLabel("Password").fill("password123"); await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("combobox", { name: "Suspension" }).selectOption(actionId); await page.getByLabel("Why are you appealing?").fill("Keep this draft"); await page.getByRole("button", { name: "Submit appeal" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "session expired" })).toBeVisible();
  await page.getByLabel("Password").fill("password123"); await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Why are you appealing?")).toHaveValue("Keep this draft");
  await expect(page.getByRole("combobox", { name: "Suspension" })).toHaveValue(actionId);
});

test("a member reports a public post", async ({ page }) => {
  let submitted = false;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === `/api/v1/posts/${actionId}`) return route.fulfill({ json: { data: { id: actionId, kind: "OFFER", title: "Example offer", scope: "Example details", durationMinutes: 60, mode: "REMOTE", location: null, member: { id: actionId, name: "Alex" }, skill: { name: "Design" } } } });
    if (path === "/api/v1/reports" && request.method() === "POST") { submitted = request.postDataJSON().reason === "SPAM"; return route.fulfill({ status: 201, json: { data: {} } }); }
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.goto(`/posts/${actionId}`);
  await page.getByRole("button", { name: "Report post" }).click();
  await page.getByLabel("Reason").selectOption("SPAM"); await page.getByLabel("Details").fill("Repeated promotion");
  await page.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByText("Report submitted for review.")).toBeVisible(); expect(submitted).toBe(true);
});

test("administrators can distinguish exchanges before cancelling", async ({ page }, testInfo) => {
  await page.route("**/api/v1/admin/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/admin/overview") return route.fulfill({ json: { data: { members: 2, activeMembers: 2, suspendedMembers: 0, openReports: 0, pendingSkills: 0, openPosts: 0 } } });
    return route.fulfill({ json: { data: [{ id: actionId, status: "ACCEPTED", createdAt: "2030-01-01T00:00:00Z", memberA: { id: actionId, name: "Alex", status: "ACTIVE" }, memberB: { id: actionId, name: "Taylor", status: "ACTIVE" }, currentRevision: { author: { id: actionId, name: "Alex" }, offeredSkill: { name: "Design" }, requestedSkill: { name: "Writing" }, scope: "Portfolio feedback", durationMinutes: 60, mode: "REMOTE" }, session: null }], meta: { page: 1, limit: 20, total: 1 } } });
  });
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto("/admin");
  await page.getByRole("button", { name: "Exchanges", exact: true }).click();
  await expect(page.getByText("Alex offers Design for Writing", { exact: false })).toBeVisible();
  await expect(page.getByText("Portfolio feedback", { exact: false })).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({ path: testInfo.outputPath("admin-exchanges-desktop.png"), fullPage: true });
});
