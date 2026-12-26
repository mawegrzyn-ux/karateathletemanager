import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// The app draws its own icons, in the colour of the text beside them. Only an
// emoji that a club has picked itself is shown as that emoji.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

const emojiOn = (page: Page) =>
  page.evaluate(() => document.body.innerText.match(/\p{Emoji_Presentation}/gu));

test("the standard types are drawn, a club's own emoji stays", async ({
  page,
}) => {
  const mia = await app.createAthlete("Mia");
  const [club] = await app.api.query("SELECT id FROM nk_clubs");
  await app.createEvent("Kihon class", mia, 0, { club_id: club.id });
  await app.createEvent("Dragon class", mia, 0, { icon: "🐉" });
  await app.logIn(page, "admin@example.com");

  const row = (title: string) =>
    page.locator("main .isolate", { has: page.getByRole("button", { name: title }) });
  await expect(row("Dragon class")).toContainText("🐉");
  await expect(row("Kihon class").locator("svg").first()).toBeVisible();
  expect(await emojiOn(page)).toEqual(["🐉"]);

  await page.getByRole("button", { name: /Kihon class/ }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const type = page.locator("label", { hasText: /^Type/ }).locator("select");
  await expect(type.locator("option:checked")).toHaveText("Training");
});

test("a tab's icon takes the colour of its name", async ({ page }) => {
  await app.logIn(page, "admin@example.com");
  await page.goto(`${app.url}/more`);
  const colours = (name: string) =>
    page
      .getByRole("navigation")
      .getByRole("link", { name })
      .evaluate((tab) => ({
        icon: getComputedStyle(tab.querySelector("svg")!).stroke,
        name: getComputedStyle(tab.querySelector("span")!).color,
      }));
  await expect(page.getByRole("heading", { name: "More" })).toBeVisible();
  const open = await colours("More");
  const other = await colours("Schedule");
  expect(open.icon).toBe(open.name);
  expect(other.icon).toBe(other.name);
  expect(open.icon).not.toBe(other.icon);
  expect(await emojiOn(page)).toBeNull();
});
