import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// Month, week and day go to any date, and the list starts with only the week
// before and after today.

let app: Awaited<ReturnType<typeof startApp>>;
const AHEAD = 40;
const BACK = -40;

test.beforeAll(async () => {
  app = await startApp();
  const nia = await app.createAthlete("Nia");
  await app.createEvent("Class today", nia);
  await app.createEvent("Later class", nia, AHEAD);
  await app.createEvent("Earlier class", nia, BACK);
  await app.createAccount("nia@example.com", [nia]);
});
test.afterAll(() => app?.stop());

test.use({ locale: "en-GB" });

function dayFromToday(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
}

// Weeks start on a Monday.
function weeksAway(days: number) {
  return Math.floor((((new Date().getDay() + 6) % 7) + days) / 7);
}

async function press(page: Page, name: "Next" | "Previous", times: number) {
  for (let i = 0; i < times; i++) {
    await page.getByRole("button", { name, exact: true }).click();
  }
}

test("the month shows classes further away", async ({ page }) => {
  await app.logIn(page, "nia@example.com");
  await expect(page.getByText("Class today")).toBeVisible();
  await page.getByRole("button", { name: "month view" }).click();
  await expect(page.getByTitle("Class today")).toBeVisible();

  const month = (d: Date) => d.getFullYear() * 12 + d.getMonth();
  const now = month(new Date());
  await press(page, "Next", month(dayFromToday(AHEAD)) - now);
  await expect(page.getByTitle("Later class")).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await press(page, "Previous", now - month(dayFromToday(BACK)));
  await expect(page.getByTitle("Earlier class")).toBeVisible();
});

test("a week goes from Monday to Sunday", async ({ page }) => {
  await page.clock.setFixedTime("2027-01-03T12:00:00"); // a Sunday
  await app.logIn(page, "nia@example.com");
  await page.getByRole("button", { name: "week view" }).click();
  await expect(page.getByText("28 Dec – 3 Jan 2027")).toBeVisible();
  const days = page.getByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/);
  await expect(days).toHaveText([/Mon/, /Tue/, /Wed/, /Thu/, /Fri/, /Sat/, /Sun/]);

  await page.getByRole("button", { name: "month view" }).click();
  await expect(days).toHaveText(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const first = page.getByRole("button", { name: /^\d+$/ }).first();
  await expect(first).toHaveText("28");
});

test("the week shows classes further away", async ({ page }) => {
  await app.logIn(page, "nia@example.com");
  await expect(page.getByText("Class today")).toBeVisible();
  await page.getByRole("button", { name: "week view" }).click();
  await press(page, "Next", weeksAway(AHEAD));
  await expect(page.getByRole("button", { name: "Later class" })).toBeVisible();
});

test("the list still opens on today afterwards", async ({ page }) => {
  await app.logIn(page, "nia@example.com");
  await expect(page.getByText("Class today")).toBeVisible();
  await page.getByRole("button", { name: "week view" }).click();
  await press(page, "Previous", -weeksAway(BACK));
  await expect(page.getByRole("button", { name: "Earlier class" })).toBeVisible();
  await page.getByRole("button", { name: "list view" }).click();
  await expect(page.getByText("Class today")).toBeInViewport();
});

test.describe("without an answer", () => {
  test.use({ serviceWorkers: "block" });

  test("the month says that it couldn't load", async ({ page }) => {
    await page.request.post(`${app.url}/api/auth/login`, {
      data: { email: "nia@example.com", password: PASSWORD },
    });
    await page.goto(app.url);
    await expect(page.getByText("Class today")).toBeVisible();
    await page.route("**/api/events?*", (route) => route.abort());
    await page.getByRole("button", { name: "month view" }).click();
    await press(page, "Next", 2);
    await expect(page.getByText(/couldn't be loaded/)).toBeVisible();

    await page.unroute("**/api/events?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText(/couldn't be loaded/)).toHaveCount(0);
  });
});
