import { expect, test } from "@playwright/test";

test("profile setup saves details, skills, availability and portfolio links", async ({ page }) => {
  const account = { name: "Alex", email: "alex@example.invalid", bio: null, timezone: "UTC", location: null, remoteOk: false, onsiteOk: false, verifiedAt: "2026-01-01T00:00:00.000Z" };
  const category = { id: "category-1", name: "Languages", active: true };
  const skill = { id: "skill-1", name: "Spanish", categoryId: category.id };
  const skills: unknown[] = [], portfolio: unknown[] = [];
  let slots: unknown[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    if (path === "/api/v1/me" && method === "PATCH") Object.assign(account, request.postDataJSON());
    if (path === "/api/v1/me") return route.fulfill({ json: { data: account } });
    if (path === "/api/v1/categories") return route.fulfill({ json: { data: [category], meta: { total: 1 } } });
    if (path === "/api/v1/skills") return route.fulfill({ json: { data: [skill], meta: { total: 1 } } });
    if (path === "/api/v1/me/skills" && method === "POST") skills.push({ id: "member-skill-1", ...request.postDataJSON(), skill: { ...skill, status: "APPROVED", category } });
    if (path === "/api/v1/me/skills") return route.fulfill({ json: { data: skills, meta: { total: skills.length } } });
    if (path === "/api/v1/me/availability" && method === "PUT") slots = request.postDataJSON().slots;
    if (path === "/api/v1/me/availability") return route.fulfill({ json: { data: slots } });
    if (path === "/api/v1/me/portfolio" && method === "POST") portfolio.push({ id: "portfolio-1", ...request.postDataJSON() });
    if (path === "/api/v1/me/portfolio") return route.fulfill({ json: { data: portfolio, meta: { total: portfolio.length } } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Alex Smith");
  await page.getByLabel("Remotely").check();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved" })).toBeVisible();
  expect(account).toMatchObject({ name: "Alex Smith", remoteOk: true });
  await page.getByRole("combobox", { name: "Skill", exact: true }).selectOption(skill.id);
  await page.getByRole("button", { name: "Add skill", exact: true }).click();
  await expect(page.getByText("Offering · beginner")).toBeVisible();
  await page.getByRole("button", { name: "Add hours" }).click();
  await expect(page.getByText("09:00–10:00")).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("A project");
  await page.getByLabel("Link", { exact: true }).fill("https://example.invalid/project");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByRole("link", { name: "Open link for A project" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("profile explains when sign-in is required", async ({ page }) => {
  await page.route("**/api/v1/**", (route) => route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } }));
  await page.goto("/profile");
  await expect(page.getByRole("alert").filter({ hasText: "Please sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
});

test("home exposes the profile link on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Profile", exact: true })).toHaveAttribute("href", "/profile");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
