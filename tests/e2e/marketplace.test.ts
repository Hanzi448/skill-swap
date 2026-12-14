import { expect, test } from "@playwright/test";

test("marketplace supports creating, searching and saving posts on mobile", async ({ page }) => {
  const category = { id: "category-1", name: "Technology" };
  const skill = { id: "skill-1", name: "programming", categoryId: category.id };
  const posts: Record<string, unknown>[] = [];
  let saved = false, searchQuery = "";
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    const meta = (total: number) => ({ page: 1, limit: 10, total });
    if (path === "/api/v1/skills") return route.fulfill({ json: { data: [skill], meta: meta(1) } });
    if (path === "/api/v1/categories") return route.fulfill({ json: { data: [category], meta: meta(1) } });
    if (path === "/api/v1/members") return route.fulfill({ json: { data: [], meta: meta(0) } });
    if (path === "/api/v1/posts" && method === "POST") {
      posts.push({ ...request.postDataJSON(), id: "post-1", status: "OPEN", member: { id: "member-1", name: "Alex" }, skill: { id: skill.id, name: skill.name, category } });
      return route.fulfill({ status: 201, json: { data: posts[0] } });
    }
    if (path === "/api/v1/posts" || path === "/api/v1/me/posts") {
      if (path === "/api/v1/posts") searchQuery = new URL(request.url()).searchParams.get("q") ?? "";
      return route.fulfill({ json: { data: posts, meta: meta(posts.length) } });
    }
    if (path === "/api/v1/bookmarks/post-1") { saved = method === "PUT"; return route.fulfill({ status: 204 }); }
    if (path === "/api/v1/bookmarks") return route.fulfill({ json: { data: saved ? posts : [], meta: meta(saved ? posts.length : 0) } });
    return route.fulfill({ status: 404, json: { error: { message: "Not found" } } });
  });
  await page.setViewportSize({ width: 360, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/marketplace");
  await expect(page.getByRole("heading", { name: "Marketplace" })).toBeVisible();
  await page.locator("#post-form").getByRole("combobox", { name: "Skill" }).selectOption(skill.id);
  await page.getByLabel("Title", { exact: true }).fill("Programming practice");
  await page.getByLabel("Description", { exact: true }).fill("Practice together.");
  await page.getByRole("button", { name: "Create post" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Post created." })).toBeVisible();
  await page.getByLabel("Search", { exact: true }).fill("programming");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect.poll(() => searchQuery).toBe("programming");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Post saved." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Saved posts" }).locator("..").getByText("Programming practice")).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Post removed" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("people and post results paginate independently", async ({ page }) => {
  const memberPages: number[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(), url = new URL(request.url()), number = Number(url.searchParams.get("page") ?? "1");
    const meta = { page: number, limit: 10, total: 11 };
    if (url.pathname === "/api/v1/posts") return route.fulfill({ json: { data: [{ id: `post-${number}`, kind: "OFFER", title: `Post page ${number}`, scope: "Example", durationMinutes: 60, mode: "REMOTE", location: null, status: "OPEN", expiresAt: null, member: { id: "member", name: "Alex" }, skill: { id: "skill", name: "programming", category: { id: "category", name: "Technology" } } }], meta } });
    if (url.pathname === "/api/v1/members") { memberPages.push(number); return route.fulfill({ json: { data: [{ id: `member-${number}`, name: `Person page ${number}`, location: null }], meta } }); }
    if (url.pathname === "/api/v1/categories" || url.pathname === "/api/v1/skills") return route.fulfill({ json: { data: [], meta: { total: 0 } } });
    return route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } });
  });
  await page.goto("/marketplace");
  await expect(page.getByText("Post page 1")).toBeVisible();
  await expect(page.getByText("Person page 1")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).last().click();
  await expect.poll(() => memberPages).toContain(2);
  await expect(page.getByText("Person page 2")).toBeVisible();
  await expect(page.getByText("Post page 1")).toBeVisible();
});
