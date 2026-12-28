import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// What a page says when it has nothing to show: what happened, and a button
// that gets on with it. Its title and search stay.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  const ada = await app.createAthlete("Ada");
  const ben = await app.createAthlete("Ben");
  await app.createEvent("Class today", ada);
  await app.createEvent("Class in twelve days", ben, 12);
  await app.createAccount("ada@example.com", [ada]);
  await app.createAccount("ben@example.com", [ben]);
});
test.afterAll(() => app?.stop());

// Without the service worker, so that answers can be held back here.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

const tryAgain = (page: Page) => page.getByRole("button", { name: "Try again" });

async function signIn(page: Page, email = "admin@example.com") {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email, password: PASSWORD },
  });
}

// Every answer but who is signed in, until the returned function is called.
async function breakServer(page: Page) {
  const all = (url: URL) =>
    url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/auth/");
  await page.route(all, (route) =>
    route.fulfill({ status: 500, json: { error: { message: "No" } } })
  );
  return () => page.unroute(all);
}

test("a schedule that didn't load can be asked for again", async ({ page }) => {
  await signIn(page, "ada@example.com");
  const repair = await breakServer(page);
  await page.goto(app.url);
  await expect(page.getByText("The schedule couldn't be loaded.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
  await expect(page.getByText("Offline")).toHaveCount(0);

  await repair();
  await tryAgain(page).click();
  await expect(page.getByText("Class today")).toBeInViewport();
  await expect(tryAgain(page)).toHaveCount(0);
});

const LISTS = [
  ["/athletes", "Athletes"],
  ["/grades", "Grades"],
  ["/training-programs", "Training"],
  ["/admin/users", "Users"],
  ["/admin/associations", "Associations"],
  ["/admin/clubs", "Clubs"],
  ["/admin/coaches", "Coaches"],
  ["/admin/referees", "Referees"],
  ["/admin/training-modules", "Training"],
  ["/admin/katas", "Katas"],
  ["/admin/karate-styles", "Karate styles"],
  ["/admin/training-module-types", "Training labels"],
  ["/admin/event-types", "Schedule types"],
  ["/admin/venues", "Venues"],
  ["/admin/coach-roles", "Coach roles"],
];

test("every list keeps its title and loads when asked again", async ({ page }) => {
  await signIn(page);
  for (const [path, title] of LISTS) {
    await test.step(path, async () => {
      const repair = await breakServer(page);
      await page.goto(`${app.url}${path}`);
      const heading = page.getByRole("heading", { name: title, exact: true });
      await expect(page.getByRole("alert")).toContainText("couldn't be loaded");
      await expect(heading).toBeVisible();

      await repair();
      await tryAgain(page).click();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByLabel("Loading")).toHaveCount(0);
      await expect(heading).toBeVisible();
    });
  }
});

test("a search that finds nothing says so and can be cleared", async ({ page }) => {
  await signIn(page);
  await page.goto(`${app.url}/admin/clubs`);
  await page.getByPlaceholder("Search clubs").fill("zzz");
  await expect(page.getByText("Nothing matches “zzz”.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("button", { name: "Test club" })).toBeVisible();
  await expect(page.getByPlaceholder("Search clubs")).toHaveValue("");
});

test("a search for an athlete survives a failure", async ({ page }) => {
  await signIn(page);
  await page.goto(`${app.url}/athletes`);
  const box = page.getByPlaceholder("Search by name");
  const search = page.getByRole("button", { name: "Search", exact: true });
  await expect(page.getByRole("button", { name: "Ada Test" })).toBeVisible();

  const repair = await breakServer(page);
  await box.fill("Ben");
  await search.click();
  await expect(page.getByText("The athletes couldn't be loaded.")).toBeVisible();
  await repair();
  await tryAgain(page).click();
  await expect(page.getByRole("button", { name: "Ben Test" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ada Test" })).toHaveCount(0);
  await expect(box).toHaveValue("Ben");

  await box.fill("zzz");
  await search.click();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("button", { name: "Ada Test" })).toBeVisible();
  await expect(box).toHaveValue("");
});

test("a schedule search says which days it looked at", async ({ page }) => {
  await signIn(page, "ada@example.com");
  await page.goto(app.url);
  await expect(page.getByText("Class today")).toBeInViewport();
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByPlaceholder("Search schedule").fill("zzz");
  await expect(page.getByText(/Nothing matches “zzz” from .+ to .+\./)).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByText("Class today")).toBeInViewport();
});

test("a fortnight without classes isn't the end of the schedule", async ({ page }) => {
  await signIn(page, "ben@example.com");
  await page.goto(app.url);
  await expect(page.getByText(/Nothing scheduled from .+ to .+\./)).toBeVisible();
  await page.getByRole("button", { name: "Show later dates" }).click();
  await expect(page.getByText("Class in twelve days")).toBeVisible();
});

test("without a connection it says so, and loads once there is one", async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.goto(`${app.url}/more`);
  const athletes = page.locator("nav").getByRole("link", { name: "Athletes" });
  await expect(athletes).toBeVisible();
  await context.setOffline(true);
  await athletes.click();
  await expect(
    page.getByText("You're offline, so the athletes can't be loaded.")
  ).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Ada Test" })).toBeVisible();
});

test("only a private profile is called private", async ({ page }) => {
  await signIn(page, "ada@example.com");
  const [{ id: ben }] = await app.api.query(
    "SELECT id FROM nk_athletes WHERE first_name = 'Ben'"
  );
  const repair = await breakServer(page);
  await page.goto(`${app.url}/athletes/${ben}/profile`);
  await expect(page.getByText("The profile couldn't be loaded.")).toBeVisible();
  await repair();
  await tryAgain(page).click();
  await expect(page.getByText("This profile is private.")).toBeVisible();
  await page.goto(`${app.url}/athletes/999999/profile`);
  await expect(page.getByText("This athlete isn't there any more.")).toBeVisible();
});

test("an address that isn't there leads back to the schedule", async ({ page }) => {
  await signIn(page, "ada@example.com");
  await page.goto(`${app.url}/no/such/page`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "More" })).toBeVisible();
  await page.getByRole("button", { name: "Go to schedule" }).click();
  await expect(page.getByText("Class today")).toBeInViewport();
  await expect(page).toHaveURL(`${app.url}/`);
});
