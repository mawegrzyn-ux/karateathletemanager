import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// Getting from one page to another: tabs, tiles, the back button, and
// addresses opened directly.

let app: Awaited<ReturnType<typeof startApp>>;
let athleteId: number;

test.beforeAll(async () => {
  app = await startApp();
  athleteId = await app.createAthlete("Leo");
  await app.createEvent("Class for Leo", athleteId);
  await app.createAccount("leo@example.com", [athleteId]);
});
test.afterAll(() => app?.stop());

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
const path = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return pathname + search;
};

test("tabs, tiles and the back button go where they should", async ({ page }) => {
  await app.logIn(page, "leo@example.com");
  await expect(page.getByText("Class for Leo")).toBeVisible();
  const schedule = page.locator('nav a[href="/"]');
  const more = page.locator('nav a[href="/more"]');
  await expect(schedule).toHaveAttribute("aria-current", "page");

  await more.click();
  await expect(heading(page, "More")).toBeVisible();
  await expect(more).toHaveAttribute("aria-current", "page");
  await expect(schedule).not.toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "🥋 Grades" }).click();
  await expect(heading(page, "Grades")).toBeVisible();

  await page.reload();
  await expect(heading(page, "Grades")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "More")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Class for Leo")).toBeVisible();
  await page.goForward();
  await expect(heading(page, "More")).toBeVisible();
});

test("every tile on More opens its page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await app.logIn(page, "admin@example.com");
  await page.locator('nav a[href="/more"]').click();
  const tiles = page.locator("main a");
  await expect(tiles.first()).toBeVisible();
  const addresses = await tiles.evaluateAll((links) =>
    links.map((a) => a.getAttribute("href")!)
  );
  expect(addresses.length).toBeGreaterThan(20);
  for (const address of addresses) {
    await page.locator(`main a[href="${address}"]`).click();
    await expect(heading(page, "More")).toHaveCount(0);
    // Without pgvector, which the tests don't have, that one keeps loading.
    if (address !== "/admin/knowledge-base") {
      await expect(page.locator("h1, h2").first(), address).toBeVisible();
    }
    expect(path(page)).toBe(address);
    await page.goBack();
    await expect(heading(page, "More")).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("a page that isn't yours sends you on, and back doesn't return to it", async ({
  page,
}) => {
  await page.goto(`${app.url}/register`);
  await page.goto(`${app.url}/athletes/${athleteId}/profile`);
  await expect(heading(page, "Log in")).toBeVisible();
  expect(path(page)).toBe("/login");
  await page.goBack();
  await expect.poll(() => path(page)).toBe("/register");

  await app.logIn(page, "leo@example.com");
  await page.goto(`${app.url}/admin/users`);
  await expect(page.getByText("Class for Leo")).toBeVisible();
  expect(path(page)).toBe("/");
});

test("an answer in the address is read once and then gone from it", async ({
  page,
}) => {
  await app.logIn(page, "leo@example.com");
  await page.goto(`${app.url}/google-calendar?error=access_denied`);
  await expect(page.getByText("Couldn't connect Google Calendar")).toBeVisible();
  await expect.poll(() => path(page)).toBe("/google-calendar");
});
