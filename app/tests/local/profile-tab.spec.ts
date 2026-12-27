import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// The first tab is a round photo with a first name under it, shaped like the
// other tabs, so that a guardian sees whose profile is open.

const PHOTO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='90' height='60'/%3E";

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  const jo = await app.createAthlete("Jo");
  const mia = await app.createAthlete("Mia");
  await app.api.query("UPDATE nk_athletes SET photo_url = $1 WHERE id = $2", [PHOTO, mia]);
  await app.createAccount("jo@example.com", [jo, mia, await app.createAthlete("Maximiliana-Josephine")]);
  await app.api.query("UPDATE nk_users SET photo_url = $1 WHERE email = 'jo@example.com'", [`${PHOTO}#jo`]);

  await app.createAccount("kim@example.com", [await app.createAthlete("Kim")]);
  await app.api.query(
    `WITH coach AS (INSERT INTO nk_coaches (first_name, last_name) VALUES ('Kim', 'Test') RETURNING id),
          link AS (INSERT INTO nk_user_coaches (user_id, coach_id)
                   SELECT u.id, coach.id FROM nk_users u, coach WHERE u.email = 'kim@example.com')
     UPDATE nk_users SET coach_id = (SELECT id FROM coach) WHERE email = 'kim@example.com'`
  );
});
test.afterAll(() => app?.stop());

test.use({ viewport: { width: 320, height: 640 } });

const tab = (page: Page) => page.locator("nav a").first();
const name = (page: Page) => tab(page).locator("span").last();

async function switchTo(page: Page, person: string) {
  await tab(page).click();
  const profile = page.getByRole("button", { name: person });
  await profile.click();
  await expect(profile).toContainText("Active");
  await page.getByRole("link", { name: "Back to app" }).click();
}

test("the tab has the face and first name of whoever's profile is open", async ({ page }) => {
  await app.logIn(page, "jo@example.com");
  await expect(name(page)).toHaveText("Jo");
  await expect(tab(page)).toHaveAccessibleName("Profile, Jo Test, Athlete");

  await switchTo(page, "Mia Test");
  await expect(name(page)).toHaveText("Mia");
  await expect(tab(page).locator("img")).toHaveAttribute("src", PHOTO);

  // A photo that can't be loaded isn't a broken picture.
  await page.locator("nav img").dispatchEvent("error");
  await expect(tab(page)).toHaveText("MTMia");

  // No photo of their own: their initials, not their guardian's face.
  await switchTo(page, "Maximiliana");
  await expect(name(page)).toHaveText("Maximiliana-Josephine");
  await expect(tab(page).locator("img")).toHaveCount(0);
});

test("it's shaped like the other tabs, however long the name", async ({ page }) => {
  await app.logIn(page, "jo@example.com");
  for (const person of ["Mia Test", "Maximiliana"]) {
    await switchTo(page, person);
    await expect(name(page)).toHaveText(new RegExp(person.split(" ")[0]));
    const [first, ...others] = await page.locator("nav a").evaluateAll((tabs) =>
      tabs.map((el) => {
        const box = el.getBoundingClientRect();
        const label = el.querySelector(":scope > span:last-child")!.getBoundingClientRect();
        const face = el.querySelector("img, .rounded-full, svg")!.getBoundingClientRect();
        return { box, label, face };
      })
    );
    expect(others).toHaveLength(2);
    for (const other of others) {
      expect(first.box.width).toBeCloseTo(other.box.width, 0);
      expect(first.box.height).toBeCloseTo(other.box.height, 0);
      expect(first.label.top).toBeCloseTo(other.label.top, 0);
      expect(other.box.right).toBeLessThanOrEqual(320);
    }
    expect(first.face.width).toBe(first.face.height);
    expect(first.label.top).toBeGreaterThanOrEqual(first.face.bottom);
    expect(first.label.left).toBeGreaterThanOrEqual(first.box.left);
    expect(first.label.right).toBeLessThanOrEqual(first.box.right);
  }
});

test("it stays put when there are more tabs than fit", async ({ page }) => {
  await app.logIn(page, "admin@example.com");
  const nav = page.locator("nav");
  await expect(nav).toContainText("Osu");
  await nav.evaluate((el) => el.scrollTo(999, 0));
  expect(await nav.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const face = await nav.getByText("Admin", { exact: true }).boundingBox();
  expect(face!.x).toBeGreaterThanOrEqual(0);
  const more = (await nav.getByRole("link", { name: "More" }).boundingBox())!;
  expect(more.x + more.width).toBeLessThanOrEqual(320);
});

test("someone who is coach and athlete sees which of the two is open", async ({ page }) => {
  await app.logIn(page, "kim@example.com");
  await expect(name(page)).toHaveText("Athlete");
  await switchTo(page, "Coach");
  await expect(name(page)).toHaveText("Coach");
});
