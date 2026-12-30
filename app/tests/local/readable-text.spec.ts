import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// Text that can be read at arm's length: 14 px or more, only the labels of
// tabs and badges are smaller, and dark enough for what it stands on. Dates
// are written the way people say them.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
  const mia = await app.createAthlete("Mia");
  await app.createEvent("Kihon class", mia);
  const kihon = await app.createSession("Kihon basics", [{ item_type: "exercise", name: "Oi-zuki", sets: 3, reps: 10 }]);
  await app.api.admin.post("/training-programs", {
    title: "Kick block",
    duration_weeks: 2,
    sessions: [{ weekday: 1, training_module_id: kihon }],
  });
  const [grade] = await app.api.query("SELECT id FROM nk_grade_levels LIMIT 1");
  const grading = { grade_id: grade.id, graded_at: "2024-03-01", passed: true };
  await app.api.admin.post(`/athletes/${mia}/gradings`, grading);
  await app.api.query(
    `INSERT INTO nk_competition_results
       (athlete_id, competition_name, competition_date, final_position)
     VALUES ($1, 'Winter Open', '2024-12-07', '2nd')`,
    [mia]
  );
  await app.api.query(
    `INSERT INTO nk_athlete_posts (athlete_id, title, body, created_at)
     VALUES ($1, 'New belt', 'So happy', '2024-03-02T12:00:00Z')`,
    [mia]
  );
  await app.createAccount("mia@example.com", [mia]);
});
test.afterAll(() => app?.stop());

test.use({ viewport: { width: 390, height: 844 }, locale: "en-GB" });

// Every piece of text on the page that is under 14 px or too pale, except
// the labels of tabs and badges and the initials that stand in for a photo.
const hardToRead = (page: Page) =>
  page.evaluate(() => {
    const rgba = (colour: string) => {
      const [r, g, b, a = 1] = colour.match(/[\d.]+/g)!.map(Number);
      return { r, g, b, a };
    };
    type Colour = ReturnType<typeof rgba>;
    const mix = (top: Colour, under: Colour) => {
      const of = (k: "r" | "g" | "b") => top[k] * top.a + under[k] * (1 - top.a);
      return { r: of("r"), g: of("g"), b: of("b"), a: 1 };
    };
    const light = ({ r, g, b }: Colour) => {
      const [x, y, z] = [r, g, b].map((v) =>
        v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
      );
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const el = walker.currentNode.parentElement!;
      if (!/[a-z\d]/i.test(text) || !el.checkVisibility({ opacityProperty: true })) continue;
      if (el.closest("nav, .rounded-full:not(button), script, style, option")) continue;
      const style = getComputedStyle(el);
      const size = parseFloat(style.fontSize);
      if (size < 14) found.add(`${size} px: ${text}`);

      const layers: Colour[] = [];
      let picture = false;
      for (let e: Element | null = el; e; e = e.parentElement) {
        const { backgroundColor, backgroundImage } = getComputedStyle(e);
        picture ||= backgroundImage !== "none";
        layers.unshift(rgba(backgroundColor));
        if (layers[0].a === 1) break;
      }
      if (picture) continue;
      const white = { r: 255, g: 255, b: 255, a: 1 };
      const behind = layers.reduce((under, top) => mix(top, under), white);
      const a = light(mix(rgba(style.color), behind));
      const b = light(behind);
      const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      // White on a type's own colour: 3 is enough for a bold word or an icon.
      const strong = Number(style.fontWeight) >= 600 && light(rgba(style.color)) > 0.9;
      if (contrast < (strong || size >= 24 ? 3 : 4.5)) {
        found.add(`${contrast.toFixed(1)}:1: ${text}`);
      }
    }
    return [...found];
  });

type Step = (page: Page) => Promise<unknown>;
const press = (name: string | RegExp): Step => (page) =>
  page.getByRole("button", { name }).first().click();

const pressAll = (...names: (string | RegExp)[]): Step => async (page) => {
  for (const name of names) await press(name)(page);
};

const SCREENS: Record<string, [string, string, Step?][]> = {
  "mia@example.com": [
    ["the schedule", "/"],
    ["a class", "/", press(/Kihon class/)],
    ["the day", "/", press("Day view")],
    ["the week", "/", press("Week view")],
    ["the month", "/", press("Month view")],
    ["the filter", "/", press(/Filter/)],
    ["the profile", "/profile"],
    ["editing the profile", "/profile", press("Edit profile")],
    ["More", "/more"],
    ["the grades", "/grades"],
    ["a programme", "/training-programs", press(/^Kick block/)],
  ],
  "admin@example.com": [
    ["the types to add", "/", pressAll("Add", "More types")],
    ["a new event", "/", pressAll("Add", /^Training$/, "More options")],
    ["when it is", "/", pressAll("Add", /^Training$/, /^When/)],
    ["how often", "/", pressAll("Add", /^Training$/, /^Repeats/, /^Other/)],
    ["an athlete", "/athletes", press(/Mia Test/)],
    ["a club", "/admin/clubs", press(/Test club/)],
    ["training", "/admin/training-modules"],
    ["a new session", "/admin/training-modules", pressAll("Add", "More options")],
    ["an exercise", "/admin/training-modules", pressAll("Open Kihon", /^Oi-zuki/)],
    ["a new programme", "/training-programs", pressAll("Add", "Monday", "More options")],
    ["a programme", "/training-programs", press(/^Kick block/)],
    ["starting it", "/training-programs", pressAll(/^Kick block/, /^Start for/)],
    ["the menu", "/menu-settings"],
    ["More", "/more"],
  ],
};

async function findHardToRead(page: Page, email: string, screens: [string, string, Step?][]) {
  await app.logIn(page, email);
  const found: Record<string, string[]> = {};
  for (const [name, path, open] of screens) {
    await page.goto(app.url + path);
    await page.waitForLoadState("networkidle");
    if (open) {
      await open(page);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400); // the panel slides in
    }
    const texts = await hardToRead(page);
    if (texts.length) found[name] = texts;
  }
  return found;
}

for (const [email, screens] of Object.entries(SCREENS)) {
  test(`no small or pale text for ${email.split("@")[0]}`, async ({ page }) => {
    expect(await findHardToRead(page, email, screens)).toEqual({});
  });
}

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("no small or pale text", async ({ page }) => {
    const found = await findHardToRead(page, "mia@example.com", [
      ["the schedule", "/"],
      ["the day", "/", press("Day view")],
      ["the week", "/", press("Week view")],
      ["the month", "/", press("Month view")],
      ["a class in the week", "/", pressAll("Week view", /Kihon class/)],
      ["the profile", "/profile"],
      ["More", "/more"],
    ]);
    expect(found).toEqual({});
  });
});

test("dates are written out, never 2024-03-01", async ({ page }) => {
  await app.logIn(page, "mia@example.com");
  await page.goto(`${app.url}/profile`);
  await expect(page.getByText("Sat 2 Mar 2024")).toBeVisible(); // the post
  await page.getByRole("button", { name: "Edit profile" }).click();
  await expect(page.getByText("1 Mar 2024", { exact: true })).toBeVisible();
  await expect(page.getByText("7 Dec 2024", { exact: true })).toBeVisible();
  await expect(page.getByText(/\d{4}-\d\d-\d\d/)).toHaveCount(0);
});
