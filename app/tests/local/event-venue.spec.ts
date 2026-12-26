import { test, expect } from "@playwright/test";
import { startApp } from "./app";

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

test("athletes and guardians see where a class is", async ({ page }) => {
  const [club] = (await app.api.admin.get("/admin/clubs")).body.clubs;
  const { body } = await app.api.admin.post(`/admin/clubs/${club.id}/venues`, {
    name: "Main hall",
    address: "12 Mill Lane",
    contact_phone: "0123 456",
  });
  const mia = await app.createAthlete("Mia");
  const ben = await app.createAthlete("Ben");
  const at = { venue_id: body.venue.id };
  await app.createEvent("Mia's class", mia, 0, at);
  await app.createEvent("Ben's class", ben, 0, at);
  await app.createAccount("mia@example.com", [mia, ben]);
  await app.logIn(page, "mia@example.com");

  const seesTheHall = async (title: string) => {
    await page.getByText(title).click();
    await expect(page.getByText("Main hall", { exact: true })).toBeVisible();
    await expect(page.getByText("12 Mill Lane", { exact: true })).toBeVisible();
    await expect(page.getByText("0123 456")).toHaveCount(0);
  };
  await seesTheHall("Mia's class");

  // Now as Ben's guardian.
  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: ben },
  });
  await page.goto(`${app.url}/`);
  await seesTheHall("Ben's class");
});
