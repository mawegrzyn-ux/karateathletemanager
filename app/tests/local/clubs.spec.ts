import { test, expect } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

test("a club admin taken off and put back is an ordinary coach", async ({
  page,
}) => {
  await app.api.admin.post("/admin/coaches", {
    first_name: "Hana",
    last_name: "Test",
  });
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  await page.goto(`${app.url}/admin/clubs`);
  await page.getByRole("button", { name: "Test club" }).click();

  await page.getByRole("button", { name: /^Coaches/ }).click();
  const hana = page.getByRole("button", { name: /^Hana Test/ });
  const star = page.getByRole("button", { name: /^[★☆]$/ });
  await hana.click();
  await star.click();
  await expect(star).toHaveText("★");

  // Off by mistake, and on again.
  await hana.click();
  await expect(star).toHaveCount(0);
  await hana.click();
  await expect(star).toHaveText("☆");
  const [row] = await app.api.query("SELECT is_admin FROM nk_coach_clubs");
  expect(row.is_admin).toBe(false);
});
