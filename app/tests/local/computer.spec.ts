import { test, expect, type Locator, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// The layout of a computer: tabs at the left, the page beside them, and the
// open record beside the page instead of over it.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  const nia = await app.createAthlete("Nia");
  await app.createAthlete("Tom");
  await app.createEvent("Beginners", nia, 0, { start_time: "17:00", end_time: "18:00" });
  await app.createEvent("Kumite", nia);
  await app.createEvent("Kata", nia);
  await app.createEvent("Rest day", nia, 0, { start_time: null, end_time: null });
  await app.createAccount("nia@example.com", [nia]);
});
test.afterAll(() => app?.stop());

async function openAs(page: Page, email: string, path = "/") {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email, password: PASSWORD },
  });
  await page.goto(app.url + path);
}

const box = async (part: Locator) => (await part.boundingBox())!;
const panel = (page: Page) => page.locator("[data-panel]");

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("the tabs stand at the left on every page, the profile too", async ({ page }) => {
    await openAs(page, "nia@example.com");
    for (const path of ["/", "/profile", "/more"]) {
      await page.goto(app.url + path);
      const tabs = page.locator("nav");
      await expect(tabs.getByRole("link")).toHaveCount(3);
      const nav = await box(tabs);
      expect([nav.x, nav.y, nav.height]).toEqual([0, 0, 900]);
      expect((await box(page.locator("main"))).x).toBe(nav.width);
    }
    await expect(page.getByRole("link", { name: "Back to app" })).toBeHidden();
  });

  test("an open record stands beside the list and is marked in it", async ({ page }) => {
    await openAs(page, "admin@example.com", "/athletes");
    const nia = page.getByRole("button", { name: "Nia Test" });
    const tom = page.getByRole("button", { name: "Tom Test" });
    await nia.click();
    await expect(nia).toHaveAttribute("aria-current", "true");
    await expect
      .poll(async () => {
        const [row, side] = [await box(nia), await box(panel(page))];
        return row.x + row.width <= side.x && side.x + side.width === 1440;
      })
      .toBe(true);
    // So the "+" is still there, and so is the next row.
    await tom.click();
    await expect(tom).toHaveAttribute("aria-current", "true");
    await expect(nia).toHaveAttribute("aria-current", "false");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New athlete" })).toBeVisible();
  });

  test("Escape leaves the field first, then closes what's on top", async ({ page }) => {
    await openAs(page, "admin@example.com", "/athletes");
    await page.getByRole("button", { name: "Tom Test" }).click();
    await page.getByLabel("Phone", { exact: true }).fill("0123");
    await page.keyboard.press("Escape");
    await expect
      .poll(() => app.api.query("SELECT phone FROM nk_athletes WHERE first_name = 'Tom'"))
      .toEqual([{ phone: "0123" }]);
    await expect(panel(page)).toBeVisible();

    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Delete Tom Test?")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Delete Tom Test?")).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
  });

  test("the week has its days side by side, and room for two at a time", async ({ page }) => {
    await openAs(page, "nia@example.com");
    await page.getByRole("button", { name: "week view" }).click();
    const days = page.locator("[data-wide] button").filter({ hasText: /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/ });
    await expect(days).toHaveText([/Mon/, /Tue/, /Wed/, /Thu/, /Fri/, /Sat/, /Sun/]);
    const tops = new Set(await days.evaluateAll((d) => d.map((e) => e.getBoundingClientRect().y)));
    expect(tops.size).toBe(1);

    const [kumite, kata, early] = await Promise.all(
      ["Kumite", "Kata", "Beginners"].map((name) => box(page.getByRole("button", { name })))
    );
    expect(kumite.y).toBe(kata.y);
    expect(Math.abs(kumite.x - kata.x)).toBeGreaterThanOrEqual(kata.width);
    expect(early.y + early.height).toBeLessThanOrEqual(kata.y);
    expect(early.width).toBeGreaterThan(kata.width * 1.5);
    await page.getByRole("button", { name: "Kumite" }).click();
    await expect(panel(page).getByRole("heading", { name: "Kumite" })).toBeVisible();
  });

  test("the month has the names, and a day opens from it", async ({ page }) => {
    await openAs(page, "nia@example.com");
    await page.getByRole("button", { name: "month view" }).click();
    await expect(page.getByRole("button", { name: "Rest day" })).toBeVisible();
    await page.getByRole("button", { name: /17:00 Beginners/ }).click();
    await expect(panel(page).getByRole("heading", { name: "Beginners" })).toBeVisible();
    await panel(page).getByRole("button", { name: "Close" }).click();
    await page.getByText(/^\+\d more$/).or(page.locator("[data-wide] .bg-red-600")).first().click();
    await expect(page.getByText(/Press and hold/)).toBeVisible();
    await expect(page.getByText("Rest day")).toBeVisible();
  });

  test("a short list leads to later dates", async ({ page }) => {
    await openAs(page, "nia@example.com");
    await expect(page.getByText("Beginners")).toBeVisible();
    const asked = page.waitForRequest(/\/api\/events\?from=/);
    await page.getByRole("button", { name: "Show later dates" }).click();
    await asked;
  });
});

test.describe("on a small laptop", () => {
  test.use({ viewport: { width: 1024, height: 700 }, isMobile: false, hasTouch: false });

  test("everything fits, also beside an open record", async ({ page }) => {
    await openAs(page, "admin@example.com");
    const views = ["list", "day", "week", "month"].map((v) =>
      page.getByRole("button", { name: `${v} view` })
    );
    for (const open of [false, true]) {
      if (open) await page.getByRole("button", { name: /^Kumite/ }).click();
      const add = page.getByRole("button", { name: "Add", exact: true });
      await expect(add).toBeInViewport({ ratio: 1 });
      for (const view of views) await expect(view).toBeInViewport({ ratio: 1 });
      expect(
        await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth)
      ).toBe(0);
    }
    const [add, side] = [
      await box(page.getByRole("button", { name: "Add", exact: true })),
      await box(panel(page)),
    ];
    expect(add.x + add.width).toBeLessThanOrEqual(side.x);
  });
});

test.describe("on a phone", () => {
  test("the tabs stay at the bottom, and the profile has none", async ({ page }) => {
    await openAs(page, "nia@example.com");
    const { height } = page.viewportSize()!;
    const nav = await box(page.locator("nav"));
    expect(Math.round(nav.y + nav.height)).toBe(height);
    await page.goto(`${app.url}/profile`);
    await expect(page.getByRole("link", { name: "Back to app" })).toBeVisible();
    await expect(page.locator("nav")).toBeHidden();
  });

  test("two classes at the same time both show in the day", async ({ page }) => {
    await openAs(page, "nia@example.com");
    await page.getByRole("button", { name: "day view" }).click();
    for (const name of ["Kumite", "Kata"]) {
      // Fails if something else lies over it.
      await page.getByText(name, { exact: true }).click();
      await expect(panel(page).getByRole("heading", { name })).toBeVisible();
      await panel(page).getByRole("button", { name: "Close" }).click();
      await expect(panel(page)).toHaveCount(0);
      await page.waitForTimeout(350); // it slides out
    }
  });
});
