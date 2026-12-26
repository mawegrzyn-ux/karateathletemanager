import { test, expect } from "@playwright/test";
import { startApp } from "./app";

// Many Android phones are 360 wide, and less with large text switched on.
test.use({ viewport: { width: 320, height: 640 } });

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

test("no page is wider than a narrow phone", async ({ page }) => {
  const mia = await app.createAthlete("Mia");
  await app.createEvent("Kihon class", mia);
  await app.createAccount("mia@example.com", [mia]);
  await app.logIn(page, "mia@example.com");
  const fits = async (what: string) => {
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, what).toBeLessThanOrEqual(320);
  };
  for (const path of ["/", "/profile", "/grades", "/more", "/menu-settings"]) {
    await page.goto(app.url + path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await fits(path);
  }

  await page.goto(`${app.url}/profile`);
  await page.getByRole("button", { name: "Edit profile" }).click();
  await page.getByRole("button", { name: "Generate link" }).click();
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  await fits("editing the profile, with a link to copy");
});
