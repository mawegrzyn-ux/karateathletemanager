import { test, expect } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// On a computer the list stays beside the open panel, so the next record is
// one click away while the first is still open.

test.use({
  viewport: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
});

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  await app.api.admin.post("/admin/clubs", { name: "Harbour Dojo" });
  await app.api.admin.post("/admin/clubs", { name: "Hillside Dojo" });
  await app.createAthlete("Nia");
  await app.createAthlete("Tom");
});
test.afterAll(() => app?.stop());

test.beforeEach(async ({ page }) => {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
});

test("the next club shows its own name and keeps it", async ({ page }) => {
  await page.goto(`${app.url}/admin/clubs`);
  await page.getByRole("button", { name: "Harbour Dojo" }).click();
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("Harbour Dojo");

  await page.getByRole("button", { name: "Hillside Dojo" }).click();
  await expect(name).toHaveValue("Hillside Dojo");
  // In and out of the box again, which saves what's in it.
  await name.click();
  await page.getByLabel("Location", { exact: true }).fill("Hill Road 1");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH");
  await page.getByLabel("Location", { exact: true }).blur();
  await saved;
  const clubs = await app.api.query(
    "SELECT name, location FROM nk_clubs WHERE name LIKE 'H%' ORDER BY name"
  );
  expect(clubs).toEqual([
    { name: "Harbour Dojo", location: null },
    { name: "Hillside Dojo", location: "Hill Road 1" },
  ]);
});

test("the next athlete shows their own details", async ({ page }) => {
  await page.goto(`${app.url}/athletes`);
  await page.getByRole("button", { name: "Nia Test" }).click();
  await page.getByLabel("Phone", { exact: true }).first().fill("0123");
  // The click on the next row leaves the box, which saves Nia's number.
  await page.getByRole("button", { name: "Tom Test" }).click();
  await expect(page.getByLabel("First name")).toHaveValue("Tom");
  await expect(page.getByLabel("Phone", { exact: true }).first()).toHaveValue("");
  await expect
    .poll(() =>
      app.api.query("SELECT first_name, phone FROM nk_athletes ORDER BY first_name")
    )
    .toEqual([
      { first_name: "Nia", phone: "0123" },
      { first_name: "Tom", phone: null },
    ]);
});
