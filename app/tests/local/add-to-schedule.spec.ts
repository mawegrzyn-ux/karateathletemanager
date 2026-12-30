import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api";
import { addDaysStr, todayStr } from "../../src/utils/dates";
import { repeatDates, repeatRequest, weekdayOf, type Repeat } from "../../src/utils/repeat";
import { startApp } from "./app";

// Adding to the schedule: what it is, and then one screen that is filled in
// already where it can be.

let app: Awaited<ReturnType<typeof startApp>>;
let clubId: number;
let mia: number, ben: number, jon: number;

test.beforeAll(async () => {
  app = await startApp();
  const { admin } = app.api;
  // Which none of them is in.
  await admin.post("/admin/clubs", { name: "Another club" });
  clubId = (await admin.get("/admin/clubs")).body.clubs[1].id;
  [mia, ben, jon] = [
    await app.createAthlete("Mia"),
    await app.createAthlete("Ben"),
    await app.createAthlete("Jon"),
  ];
  await admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [mia, ben, jon] });
  await admin.post(`/admin/clubs/${clubId}/venues`, { name: "Main hall" });
  await createGroup("Juniors", [mia, ben]);

  const { coach } = (
    await admin.post("/admin/coaches", { first_name: "Hana", last_name: "Test" })
  ).body;
  await admin.put(`/admin/clubs/${clubId}/coaches`, { coachIds: [coach.id] });
  const { invite } = (
    await admin.post(`/admin/coaches/${coach.id}/invite-link`, {
      email: "hana@example.com",
    })
  ).body;
  await app.api
    .session()
    .post("/auth/register", { invite_token: invite.token, password: PASSWORD });
  await app.createAccount("mia@example.com", [mia]);
});
test.afterAll(() => app?.stop());

test.use({ serviceWorkers: "block", locale: "en-GB" });

async function createGroup(name: string, athleteIds: number[]) {
  const path = `/admin/clubs/${clubId}/groups`;
  const { group } = (await app.api.admin.post(path, { name })).body;
  await app.api.admin.put(`${path}/${group.id}/athletes`, { athleteIds });
}

async function openAdd(page: Page, email: string) {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email, password: PASSWORD },
  });
  await page.goto(app.url);
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

const added = (title: string) =>
  app.api.query(
    `SELECT e.event_type, e.start_date::text, e.end_date::text, e.start_time, e.end_time,
            e.location, v.name AS venue,
            ARRAY(SELECT athlete_id FROM nk_event_athletes
                  WHERE event_id = e.id ORDER BY athlete_id) AS athletes
     FROM nk_events e LEFT JOIN nk_venues v ON v.id = e.venue_id
     WHERE e.title = $1 ORDER BY e.start_date`,
    [title]
  );

test("a weekly class for a group, and then the same again", async ({ page }) => {
  await openAdd(page, "hana@example.com");
  // Three types, and the rest behind one tile. Only one club is hers, so there
  // is none to choose.
  await expect(button(page, "Training")).toBeVisible();
  await expect(button(page, /^Club/)).toHaveCount(0);
  for (const name of ["Training", "Competition", "Grading"]) {
    await expect(button(page, name)).toBeVisible();
  }
  await expect(button(page, "Seminar")).toHaveCount(0);
  await button(page, "More types").click();
  await expect(button(page, "Seminar")).toBeVisible();
  await button(page, "Training").click();

  // The club's only hall is filled in. Who it's for never is.
  await expect(page.getByLabel("Title")).toHaveValue("Training");
  await expect(button(page, /^Where/)).toContainText("Main hall");
  await button(page, "Add to schedule").click();
  await expect(page.getByRole("alert")).toContainText("Pick who it's for");
  await page.getByLabel("Title").fill("Tuesday class");
  await button(page, "+ Juniors").click();
  await expect(button(page, /^Athletes \(2\)/)).toContainText("Ben Test, Mia Test");

  const first = addDaysStr(todayStr(), 2);
  await button(page, /^When/).click();
  await page.getByLabel("Date", { exact: true }).fill(first);
  await page.getByRole("textbox", { name: "Starts" }).fill("18:00");
  await page.getByRole("textbox", { name: "Ends" }).fill("19:30");
  await button(page, "Done").click();
  await expect(button(page, /^When/)).toContainText("18:001 h 30 min, ends 19:30");

  await button(page, /^Repeats/).click();
  await button(page, /^Every week on/).click();
  await button(page, "Done").click();
  await expect(button(page, /^Repeats/)).toContainText("13 times");
  await button(page, "Add to schedule").click();
  await expect(page.getByLabel("Title")).toHaveCount(0);

  const classes = await added("Tuesday class");
  expect(classes).toHaveLength(13);
  expect(classes[0]).toEqual({
    event_type: "training",
    start_date: first,
    end_date: first,
    start_time: "18:00:00",
    end_time: "19:30:00",
    location: null,
    venue: "Main hall",
    athletes: [mia, ben],
  });

  // Next term it's two taps: it goes on where the last one ended.
  await button(page, "Add").click();
  await button(page, /^Tuesday class .* 18:00 · Main hall · Juniors$/).click();
  await expect(button(page, /^Repeats/)).toContainText("13 times");
  await button(page, "Add to schedule").click();
  await expect(page.getByLabel("Title")).toHaveCount(0);
  const both = await added("Tuesday class");
  expect(both).toHaveLength(26);
  expect(both.map((e) => e.start_date)).toEqual(
    both.map((_, week) => addDaysStr(first, week * 7))
  );
  expect(both[25]).toMatchObject({
    start_time: "18:00:00",
    end_time: "19:30:00",
    venue: "Main hall",
    athletes: [mia, ben],
  });
});

test("a group comes off again, except for who is in another", async ({ page }) => {
  await createGroup("Kata team", [ben, jon]);
  await openAdd(page, "hana@example.com");
  await button(page, "Grading").click();
  await button(page, "+ Juniors").click();
  await button(page, "+ Kata team").click();
  await expect(button(page, /^Athletes \(3\)/)).toBeVisible();
  await button(page, "✓ Juniors").click();
  await expect(button(page, /^Athletes \(2\)/)).toContainText("Ben Test, Jon Test");
});

test("a place can be typed, for a competition over two days", async ({ page }) => {
  await openAdd(page, "admin@example.com");
  await button(page, "Competition").click();
  await expect(button(page, /^Where/)).toContainText("None");
  await page.getByLabel("Title").fill("Spring cup");
  await button(page, /^Where/).click();
  await page.getByPlaceholder("Search places or type one...").fill("Sports centre");
  await button(page, /Sports centre.*Use this/).click();
  await expect(button(page, /^Where/)).toContainText("Sports centre");

  await button(page, /^When/).click();
  await page.getByLabel("All day").check();
  await page.getByLabel("Several days").check();
  await button(page, "Done").click();
  await expect(button(page, /^When/)).toContainText("All day");
  await button(page, "+ Juniors").click();
  await button(page, "Add to schedule").click();
  await expect(page.getByLabel("Title")).toHaveCount(0);
  const [cup] = await added("Spring cup");
  expect(cup).toMatchObject({
    end_date: addDaysStr(cup.start_date, 1),
    start_time: null,
    end_time: null,
    location: "Sports centre",
    venue: null,
  });

  // One place: choosing the hall takes what was typed away.
  await page.getByRole("button", { name: /Spring cup/ }).first().click();
  await button(page, "Edit").click();
  await button(page, /^Where/).click();
  await button(page, /^Main hall/).click();
  await expect
    .poll(async () => (await added("Spring cup"))[0])
    .toMatchObject({ location: null, venue: "Main hall" });
});

test("too many times is said before it's saved", async ({ page }) => {
  await openAdd(page, "admin@example.com");
  await button(page, "Training").click();
  await button(page, /^Repeats/).click();
  await button(page, "Every day").click();
  await page.getByLabel("Last day").fill(addDaysStr(todayStr(), 100));
  await expect(page.getByText(/more than 60 times/).first()).toBeVisible();
});

test("an athlete adds something for themselves", async ({ page }) => {
  await openAdd(page, "mia@example.com");
  await button(page, "Training").click();
  await expect(button(page, /^Athletes/)).toHaveCount(0);
  await page.getByLabel("Title").fill("Morning run");
  await button(page, "Add to schedule").click();
  await expect(page.getByLabel("Title")).toHaveCount(0);
  expect(await added("Morning run")).toMatchObject([{ athletes: [mia] }]);
});

test("training and time off are one type each", async ({ page }) => {
  await openAdd(page, "hana@example.com");
  await button(page, "More types").click();
  await expect(button(page, "Squad session")).toHaveCount(0);
  await expect(button(page, "Rest")).toHaveCount(0);
  await button(page, "Time off").click();
  await expect(button(page, /^When/)).toContainText("All day");

  // The rest between two exercises is still one, whatever the club's types.
  const { module } = (
    await app.api.admin.post("/training-modules", {
      title: "Sprints",
      items: [
        { item_type: "exercise", name: "Sprint", sets: 3, reps: 10 },
        { item_type: "rest", duration_seconds: 60 },
      ],
    })
  ).body;
  const day = todayStr();
  await page.request.post(`${app.url}/api/events`, {
    data: {
      title: "Sprint class",
      event_type: "training",
      start_date: day,
      end_date: day,
      athlete_ids: [mia],
      training_module_id: module.id,
    },
  });
  // As a phone still has it that hasn't been online since.
  await page.route(/\/api\/events\?/, async (route) => {
    const response = await route.fetch();
    const { events } = await response.json();
    for (const e of events) {
      if (e.title === "Sprint class") e.event_type = "squad_session";
    }
    await route.fulfill({ response, json: { events } });
  });
  await page.goto(app.url);
  await expect(button(page, /^Sprint class.*Training/)).toBeVisible();
  await button(page, /^Sprint class/).click();
  await button(page, "Edit").click();
  await button(page, /^Rest/).click();
  const type = page.getByLabel("Type").last();
  await expect(type).toHaveValue("rest");
  await expect(type.locator("option:checked")).toHaveText("Rest");
  await expect(type.locator("option", { hasText: "Squad session" })).toHaveCount(0);
});

test("a club chooses which types come first", async ({ page }) => {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  await page.goto(`${app.url}/admin/event-types`);
  await button(page, /^Seminar/).click();
  await page.getByLabel(/Show first/).click();
  await expect(button(page, /^Seminar.*First/)).toBeVisible();
  await page.goto(app.url);
  await button(page, "Add").click();
  await expect(button(page, "Seminar")).toBeVisible();
  await expect(button(page, "Travel")).toHaveCount(0);
});

test("the number of times is what will be made", async () => {
  const start = "2027-01-27"; // a Wednesday
  const until = (date: string) => ({ type: "until" as const, date });
  const rules: Repeat[] = [
    { freq: "weekly" },
    { freq: "weekly", weekdays: [1, 3, 0], end: until("2027-02-28") },
    { freq: "weekly", interval: 2, weekdays: [0, 2, 6], end: { type: "count", count: 9 } },
    { freq: "weekly", interval: 2, weekdays: [6, 0], end: { type: "count", count: 4 } },
    { freq: "daily" },
    { freq: "monthly" },
    { freq: "monthly", interval: 2, day_of_month: 31, end: until("2028-01-31") },
    { freq: "monthly", day_of_month: 5, end: { type: "count", count: 3 } },
  ];
  expect(weekdayOf(start)).toBe(3);
  for (const [i, rule] of rules.entries()) {
    const { status, body } = await app.api.admin.post("/events", {
      title: `Rule ${i}`,
      event_type: "training",
      start_date: start,
      end_date: start,
      athlete_ids: [mia],
      repeat: repeatRequest(rule, start),
    });
    expect(status).toBe(201);
    expect(repeatDates(rule, start), JSON.stringify(rule)).toEqual(
      (body.events ?? [body.event]).map((e: { start_date: string }) => e.start_date)
    );
  }
});

test("a new time for a whole series, a new day for only one", async ({ page }) => {
  const start = addDaysStr(todayStr(), 1);
  await app.api.admin.post("/events", {
    title: "Kata class",
    event_type: "training",
    start_date: start,
    end_date: start,
    start_time: "18:00",
    end_time: "19:00",
    athlete_ids: [mia],
    repeat: { freq: "weekly", end: { type: "count", count: 2 } },
  });
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  await page.goto(app.url);
  await button(page, /^Kata class/).first().click();
  await button(page, "Edit").click();
  // It asks, though the second one is later than what the schedule has loaded.
  await button(page, "The whole series").click();
  await button(page, /^When/).click();
  await page.getByLabel("Date", { exact: true }).fill(addDaysStr(start, 1));
  await page.getByRole("textbox", { name: "Starts" }).fill("17:30");
  // Nothing is saved until it's done, and the length has stayed.
  expect((await added("Kata class"))[0].start_date).toBe(start);
  await button(page, "Done").click();
  const times = { start_time: "17:30:00", end_time: "18:30:00" };
  await expect
    .poll(() => added("Kata class"))
    .toMatchObject([
      { ...times, start_date: addDaysStr(start, 1), end_date: addDaysStr(start, 1) },
      { ...times, start_date: addDaysStr(start, 7), end_date: addDaysStr(start, 7) },
    ]);
});
