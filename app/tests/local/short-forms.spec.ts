import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// The long forms: a line between the parts, and lists of people, grades and
// styles that stay closed until they're tapped.

let app: Awaited<ReturnType<typeof startApp>>;
let clubId: number;
let mia: number;
const NAMES = ["Ada", "Ben", "Cleo", "Dan", "Eva", "Finn", "Gus", "Hana", "Ida", "Jon"];

test.beforeAll(async () => {
  app = await startApp();
  const [club] = await app.api.query("SELECT id FROM nk_clubs");
  clubId = club.id;
  mia = await app.createAthlete("Mia");
  for (const name of NAMES) await app.createAthlete(name);
  const [grade] = await app.api.query("SELECT id FROM nk_grade_levels LIMIT 1");
  for (let year = 2016; year < 2026; year++) {
    await app.api.admin.post(`/athletes/${mia}/gradings`, {
      grade_id: grade.id,
      graded_at: `${year}-03-01`,
      passed: true,
    });
  }
});
test.afterAll(() => app?.stop());

test.use({
  serviceWorkers: "block", // or it answers instead of page.route
  viewport: { width: 390, height: 844 },
  locale: "en-GB",
});

async function open(page: Page, path: string, name: string) {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  await page.goto(app.url + path);
  await page.getByRole("button", { name }).click();
  await page.waitForLoadState("networkidle");
}

const members = async () =>
  (await app.api.query(
    `SELECT a.first_name FROM nk_athlete_clubs c JOIN nk_athletes a ON a.id = c.athlete_id
     WHERE c.club_id = $1 ORDER BY a.first_name`,
    [clubId]
  )).map((row: { first_name: string }) => row.first_name);

test("members are picked from a list that opens on a tap", async ({ page }) => {
  await open(page, "/admin/clubs", "Test club");
  const field = page.getByRole("button", { name: /^Athletes \(/ });
  const search = page.getByPlaceholder("Search athletes...");
  await expect(field).toHaveText("None");
  await expect(search).toHaveCount(0);

  await field.click();
  await page.getByRole("button", { name: /^Jon Test/ }).click();
  await search.fill("ad");
  await page.getByRole("button", { name: /^Ada Test/ }).click();
  await field.click();
  await expect(search).toHaveCount(0);
  await expect(field).toHaveAccessibleName(/^Athletes \(2\)/);
  await expect(field).toContainText("Jon Test");
  await expect(field).toContainText("Ada Test");
  await expect.poll(members).toEqual(["Ada", "Jon"]);

  // Those already in stand first, and a second tap takes one off.
  await field.click();
  const rows = page.getByRole("button", { name: /Test (✓ Added|\+ Add)$/ });
  await expect(rows.nth(1)).toHaveText(/✓ Added/);
  await expect(rows.nth(2)).toHaveText(/\+ Add/);
  await page.getByRole("button", { name: /^Jon Test/ }).click();
  await expect(field).toHaveText("Ada Test");
  await expect.poll(members).toEqual(["Ada"]);
});

test("picking a grade saves it and closes the list", async ({ page }) => {
  await open(page, "/athletes", "Mia Test");
  const field = page.getByRole("button", { name: /^Grade (?!.*Select)/ });
  const search = page.getByPlaceholder("Search grades...");
  await field.click();
  await search.fill("4th kyu");
  await page.getByRole("button", { name: /4th Kyu Select$/ }).click();
  await expect(search).toHaveCount(0);
  await expect(field).toHaveText(/^4th Kyu/);
  const saved = async () => {
    const [row] = await app.api.query(
      `SELECT g.name FROM nk_athletes a LEFT JOIN nk_grade_levels g ON g.id = a.grade_id
       WHERE a.id = $1`,
      [mia]
    );
    return row.name;
  };
  await expect.poll(saved).toBe("4th Kyu");

  // Tapped again, it's taken off.
  await field.click();
  await page.getByRole("button", { name: /✓ Selected$/ }).click();
  await expect(field).toHaveText("None");
  await expect.poll(saved).toBe(null);
});

test("someone let in from the club's form stays in", async ({ page }) => {
  await app.api.session().post("/auth/register", {
    email: "nia@example.com",
    password: PASSWORD,
    wants_athlete: true,
    requested_club_id: clubId,
  });
  await open(page, "/admin/clubs", "Test club");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // The next one added saves the whole list, and Nia has to be on it.
  const field = page.getByRole("button", { name: /^Athletes \(/ });
  await expect(field).toContainText("No name");
  await field.click();
  await page.getByRole("button", { name: /^Ben Test/ }).click();
  await expect.poll(members).toContain("Ben");
  const nia = await app.api.query(
    `SELECT c.athlete_id FROM nk_athlete_clubs c JOIN nk_users u USING (athlete_id)
     WHERE u.email = 'nia@example.com' AND c.club_id = $1`,
    [clubId]
  );
  expect(nia).toHaveLength(1);
});

test("a form is about two screens long, however much is in it", async ({ page }) => {
  const length = () =>
    page.evaluate(() => {
      const panels = [...document.querySelectorAll(".fixed .overflow-y-auto")];
      return Math.max(...panels.map((panel) => panel.scrollHeight));
    });
  await open(page, "/athletes", "Mia Test");
  await expect(page.getByText("Grading history (10)")).toBeVisible();
  expect(await length()).toBeLessThan(1800);
  await page.getByRole("button", { name: "Show all 10" }).click();
  await expect(page.getByText("1 Mar 2016")).toBeVisible();

  await page.goto(`${app.url}/admin/clubs`);
  await page.getByRole("button", { name: "Test club" }).click();
  await page.waitForLoadState("networkidle");
  expect(await length()).toBeLessThan(1700);
});

test("a part that doesn't load says so", async ({ page }) => {
  let down = true;
  await page.route(/\/(squads|pending-members)$/, (route) =>
    down ? route.fulfill({ status: 500, json: {} }) : route.continue()
  );
  await open(page, "/admin/clubs", "Test club");
  await expect(page.getByText("The squads couldn't be loaded.")).toBeVisible();
  await expect(page.getByText("The pending members couldn't be loaded.")).toBeVisible();
  down = false;
  await page.getByRole("button", { name: "Try again" }).last().click();
  await expect(page.getByText("Squads (0)")).toBeVisible();
});
