import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// One way to training from More, and labels that stay out of the way until
// somebody uses them.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  await app.createAccount("mia@example.com", [await app.createAthlete("Mia")]);
  await app.createSession("Kicks", [{ item_type: "exercise", name: "Mae-geri" }]);
});
test.afterAll(() => app?.stop());

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const training = (page: Page) => page.getByRole("link", { name: /training/i });

test("an athlete's Training is the programmes", async ({ page }) => {
  await app.logIn(page, "mia@example.com");
  await page.goto(`${app.url}/more`);
  await expect(training(page)).toHaveText(["Training"]);
  await training(page).click();
  await expect(page.getByRole("heading", { name: "Training programmes" })).toBeVisible();
});

test("labels are an extra, and get their tile once one is used", async ({ page }) => {
  await app.logIn(page, "admin@example.com");
  await page.goto(`${app.url}/more`);
  // Until the labels are in, there could be one more to come.
  await page.waitForLoadState("networkidle");
  await expect(training(page)).toHaveText(["Training"]);
  await training(page).click();
  await expect(button(page, "Session plans")).toBeVisible();

  // Nothing to filter by.
  await button(page, "Filter").click();
  await expect(page.getByLabel("Show archived")).toBeVisible();
  await expect(page.getByLabel("Group by label")).toHaveCount(0);
  await expect(button(page, "Technique")).toHaveCount(0);
  await button(page, "Close").last().click();

  await button(page, "Open Kicks").click();
  await button(page, "More options").click();
  await expect(page.getByRole("link", { name: "Change the labels" })).toBeVisible();
  const label = page.getByLabel("Label (optional)");
  await expect(label).toHaveValue("");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH");
  await label.selectOption({ label: "Technique" });
  await saved;
  await button(page, "Close").last().click();

  // Only the one that is used.
  await button(page, "Filter").click();
  await expect(page.getByLabel("Group by label")).toBeVisible();
  await expect(button(page, "Technique")).toBeVisible();
  await expect(button(page, "Strength")).toHaveCount(0);

  await page.goto(`${app.url}/more`);
  await expect(training(page)).toHaveText(["Training", "Training labels"]);
  await training(page).last().click();
  await expect(page.getByRole("heading", { name: "Training labels" })).toBeVisible();
  await expect(button(page, "Strength")).toBeVisible();
});
