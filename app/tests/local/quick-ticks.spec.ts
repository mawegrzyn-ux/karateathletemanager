import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// People are ticked faster than a phone in a sports hall can save.

let app: Awaited<ReturnType<typeof startApp>>;
let clubId: number;
const id: Record<string, number> = {};

test.beforeAll(async () => {
  app = await startApp();
  for (const name of ["Ada", "Ben", "Cleo"]) id[name] = await app.createAthlete(name);
  const [club] = await app.api.query("SELECT id FROM nk_clubs");
  clubId = club.id;
});
test.afterAll(() => app?.stop());

test.use({
  serviceWorkers: "block", // or it answers instead of page.route
  viewport: { width: 390, height: 844 },
});

async function open(page: Page, path: string, name: RegExp | string) {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "PUT") await new Promise((r) => setTimeout(r, 400));
    await route.fallback();
  });
  await page.goto(app.url + path);
  await page.getByRole("button", { name }).first().click();
}

const row = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}.*(\\+ Add|✓ Added)$`) });

const inClub = async () =>
  (await app.api.query(
    "SELECT athlete_id FROM nk_athlete_clubs WHERE club_id = $1 ORDER BY 1",
    [clubId]
  )).map((member: { athlete_id: number }) => member.athlete_id);

test("everyone ticked for a club is saved", async ({ page }) => {
  await open(page, "/admin/clubs", "Test club");
  await page.getByRole("button", { name: /^Athletes \(/ }).click();
  for (const name of ["Ada", "Ben", "Cleo"]) await row(page, name).click();
  await row(page, "Ben").click();
  // Shown right away, saved a moment later.
  await expect(row(page, "Cleo")).toHaveText(/✓ Added/, { timeout: 200 });
  await expect(row(page, "Ben")).toHaveText(/\+ Add/, { timeout: 200 });
  await page.getByRole("button", { name: "Close" }).click();
  await expect.poll(inClub).toEqual([id.Ada, id.Cleo]);
});

test("everyone ticked for a class is saved, a whole group too", async ({ page }) => {
  const { body } = await app.api.admin.post(`/admin/clubs/${clubId}/groups`, {
    name: "Juniors",
  });
  await app.api.admin.put(`/admin/clubs/${clubId}/groups/${body.group.id}/athletes`, {
    athleteIds: [id.Cleo],
  });
  const eventId = await app.createEvent("Kihon class", id.Ada);
  await open(page, "/", /Kihon class/);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: /^Athletes \(/ }).click();
  await page.getByRole("button", { name: /^\+ Juniors/ }).click();
  await row(page, "Ben").click();
  await expect
    .poll(async () => {
      const rows = await app.api.query(
        "SELECT athlete_id FROM nk_event_athletes WHERE event_id = $1 ORDER BY 1",
        [eventId]
      );
      return rows.map((r: { athlete_id: number }) => r.athlete_id);
    })
    .toEqual([id.Ada, id.Ben, id.Cleo]);
});

test("every profile ticked for an account is saved", async ({ page }) => {
  await app.createAccount("ada@example.com", [id.Ada]);
  await open(page, "/admin/users", /ada@example.com|Ada/);
  await page.getByRole("button", { name: /^Linked athlete profiles/ }).click();
  for (const name of ["Ben", "Cleo"]) await row(page, name).first().click();
  await expect
    .poll(async () => {
      const [{ count }] = await app.api.query(
        `SELECT COUNT(*)::int FROM nk_user_athletes ua JOIN nk_users u ON u.id = ua.user_id
         WHERE u.email = 'ada@example.com'`
      );
      return count;
    })
    .toBe(3);
});

test("a tick that isn't saved comes off again and says so", async ({ page }) => {
  await open(page, "/admin/clubs", "Test club");
  await page.route(/\/clubs\/\d+\/styles$/, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: {} })
      : route.continue()
  );
  await page.getByRole("button", { name: /^Styles \(/ }).click();
  await row(page, "Shotokan").click();
  await expect(page.getByText("That couldn't be saved. Please try again.")).toBeVisible();
  await expect(row(page, "Shotokan")).toHaveText(/\+ Add/);
});

test("styles that didn't load can't be ticked over", async ({ page }) => {
  await app.api.query(
    "INSERT INTO nk_athlete_styles (athlete_id, style_id) SELECT $1, id FROM nk_karate_styles LIMIT 1",
    [id.Ada]
  );
  await page.route(/\/athletes\/\d+\/styles$/, (route) =>
    route.fulfill({ status: 500, json: {} })
  );
  await open(page, "/athletes", /^Ada Test|Ada/);
  await expect(page.getByText("The styles couldn't be loaded.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Styles \(/ })).toHaveCount(0);
});
