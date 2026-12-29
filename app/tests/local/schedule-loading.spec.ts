import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { scrollDownTo, startApp, swipeLeft } from "./app";

// The schedule's list on a bad connection: answers that come late, all at
// once or not at all.

let app: Awaited<ReturnType<typeof startApp>>;
let nia: number;

test.beforeAll(async () => {
  app = await startApp();
  nia = await app.createAthlete("Nia");
  const tom = await app.createAthlete("Tom");
  // A class a day for four weeks. The list starts with the middle two.
  for (let day = -14; day <= 14; day++) {
    await app.createEvent(`Nia, day ${day}`, nia, day);
    await app.createEvent(`Tom, day ${day}`, tom, day);
  }
  await app.createAccount("guardian@example.com", [nia, tom]);
});
test.afterAll(() => app?.stop());

test("a class that was called off stays gone without a connection", async ({
  page,
  context,
}) => {
  const ida = await app.createAthlete("Ida");
  await app.createEvent("Class that stays", ida);
  const calledOff = await app.createEvent("Class called off", ida);
  await app.createAccount("ida@example.com", [ida]);
  await app.logIn(page, "ida@example.com");
  await expect(page.getByText("Class called off")).toBeVisible();

  await app.api.admin.del(`/events/${calledOff}`);
  await page.reload();
  await expect(page.getByText("Class that stays")).toBeVisible();
  await expect(page.getByText("Class called off")).toHaveCount(0);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline")).toBeVisible();
  await expect(page.getByText("Class that stays")).toBeVisible();
  await expect(page.getByText("Class called off")).toHaveCount(0);
});

test.describe("with answers held up", () => {
  // Without the service worker, so that they can be held up here.
  test.use({ serviceWorkers: "block" });

  test("the saved schedule stands in until the answer comes", async ({
    page,
  }) => {
    await openAsNia(page);
    const answer = await holdAnswers(page, "**/api/events?*");
    await page.clock.install();
    await page.reload();
    await answer.written;
    await expect(page.getByText(/^Nia, day/)).toHaveCount(0);
    await page.clock.fastForward(8000);
    await expect(page.getByText("Offline")).toBeVisible();
    await expect(today(page, "Nia")).toBeInViewport();

    answer.arrive();
    await expect(page.getByText("Offline")).toBeHidden();
    await expect(today(page, "Nia")).toBeInViewport();
  });

  test("an answer that comes late undoes nothing", async ({ page }) => {
    await openAsNia(page);
    const answer = await holdAnswers(page, "**/api/events?*", { times: 1 });
    await page.clock.install();
    await page.reload();
    await answer.written;
    await page.clock.fastForward(8000);
    await expect(page.getByText("Offline")).toBeVisible();

    const row = page.getByRole("button", { name: "Nia, day 0" }).locator("..");
    await expect(row).not.toContainText("✓");
    await swipeLeft(page, today(page, "Nia"));
    await expect(row).toContainText("✓");
    await scrollDownTo(page, "Nia, day 14");

    answer.arrive();
    await expect(page.getByText("Offline")).toBeHidden();
    await expect(row).toContainText("✓");
    expect(await daysOf(page, "Nia")).toEqual(range(-7, 14));
  });

  test("switching child on the schedule leaves no week out", async ({
    page,
  }) => {
    await openAsNia(page);
    // The first answer is the last to arrive.
    let first = true;
    await page.route("**/api/events?*", async (route) => {
      const delay = first ? 1000 : 0;
      first = false;
      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.continue();
    });
    await openSwitcher(page);
    await page.getByRole("button", { name: "Tom Test" }).click();

    await expect(today(page, "Tom")).toBeInViewport();
    await scrollDownTo(page, "Tom, day 14");
    expect(await daysOf(page, "Tom")).toEqual(range(-7, 14));
    expect(await daysOf(page, "Nia")).toEqual([]);
  });

  test("of two quick switches the last one counts", async ({ page }) => {
    await openAsNia(page);
    await openSwitcher(page);
    // Clearing the phone for the first takes longer than asking the server
    // for the second.
    await page.evaluate(() => {
      const cleared = new Promise<boolean>((resolve) =>
        setTimeout(resolve, 1000, true)
      );
      CacheStorage.prototype.delete = () => cleared;
    });
    const second = page.waitForResponse(
      (res) =>
        res.url().endsWith("/auth/switch-role") &&
        res.request().postDataJSON().profile_id === nia
    );
    await page.getByRole("button", { name: "Tom Test" }).click();
    await page.getByRole("button", { name: "Nia Test" }).click();
    await page.evaluate(() => caches.delete("any"));

    // Each of the two closes the sheet when it's done.
    await second;
    await expect(today(page, "Nia")).toBeVisible();
    await expect(page.getByText("Switch profile")).toBeHidden();
    await openSwitcher(page);
    await expect(page.getByRole("button", { name: "Nia Test" })).toContainText(
      "Active"
    );
    await expect(today(page, "Nia")).toBeVisible();
    expect(await daysOf(page, "Tom")).toEqual([]);
  });

  test("a switch that gets lost doesn't stop the next one", async ({ page }) => {
    await openAsNia(page);
    let lost = 0;
    await page.route("**/api/auth/switch-role", async (route) => {
      if (lost++ > 0) await route.continue();
    });
    await openSwitcher(page);
    await page.getByRole("button", { name: "Tom Test" }).click();
    await page.getByRole("button", { name: "Tom Test" }).click();
    await expect(today(page, "Tom")).toBeVisible({ timeout: 10000 });
    expect(await daysOf(page, "Nia")).toEqual([]);
  });
});

async function openAsNia(page: Page) {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "guardian@example.com", password: PASSWORD },
  });
  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: nia },
  });
  await page.goto(app.url);
  await expect(today(page, "Nia")).toBeInViewport();
}

function today(page: Page, name: string) {
  return page.getByText(`${name}, day 0`, { exact: true });
}

async function daysOf(page: Page, name: string) {
  const titles = await page.getByText(`${name}, day`).allInnerTexts();
  return titles.map((title) => Number(title.split("day ")[1]));
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

// The server answers at once, but nothing gets through until arrive().
async function holdAnswers(
  page: Page,
  url: string,
  options?: { times: number }
) {
  let arrive = () => {};
  const arriving = new Promise<void>((resolve) => (arrive = resolve));
  let write = () => {};
  const written = new Promise<void>((resolve) => (write = resolve));
  await page.route(
    url,
    async (route) => {
      const response = await route.fetch();
      write();
      await arriving;
      await route.fulfill({ response });
    },
    options
  );
  return { written, arrive };
}

// Swipes up on the Profile tab. Not with a mouse, which would drag the link.
async function openSwitcher(page: Page) {
  const tab = page.getByRole("link", { name: "Athlete" });
  await expect(async () => {
    await tab.dispatchEvent("pointerdown", { clientX: 40, clientY: 800 });
    await tab.dispatchEvent("pointermove", { clientX: 40, clientY: 700 });
    await tab.dispatchEvent("pointerup");
    await expect(page.getByText("Switch profile")).toBeVisible({ timeout: 300 });
  }).toPass();
}
