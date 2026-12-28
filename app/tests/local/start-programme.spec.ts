import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api";
import { addDaysStr, todayStr } from "../../src/utils/dates";
import { programmeDates, programmeProblem } from "../../src/utils/programmes";
import { weekdayOf } from "../../src/utils/repeat";
import { startApp } from "./app";

// A programme is put together day by day and started in one step. A group that
// does it together is one class on the coach's schedule.

let app: Awaited<ReturnType<typeof startApp>>;
let mia: number, ben: number;
let kicks: number, kumite: number;

test.beforeAll(async () => {
  app = await startApp();
  const { admin } = app.api;
  const clubId = (await admin.get("/admin/clubs")).body.clubs[0].id;
  [mia, ben] = [await app.createAthlete("Mia"), await app.createAthlete("Ben")];
  await admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [mia, ben] });
  await admin.post(`/admin/clubs/${clubId}/venues`, { name: "Main hall" });
  const groups = `/admin/clubs/${clubId}/groups`;
  const { group } = (await admin.post(groups, { name: "Juniors" })).body;
  await admin.put(`${groups}/${group.id}/athletes`, { athleteIds: [mia, ben] });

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

  const item = (name: string) => [{ item_type: "exercise", name, sets: 3, reps: 10 }];
  kicks = await app.createSession("Kicks", item("Mae-geri"));
  kumite = await app.createSession("Kumite", item("Gyaku-zuki"));
});
test.afterAll(() => app?.stop());
test.beforeEach(async () => {
  await app.api.query("DELETE FROM nk_events");
  await app.api.query("DELETE FROM nk_training_program_enrollments");
});

test.use({ serviceWorkers: "block", locale: "en-GB" });

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

async function open(page: Page, email: string, path = "/") {
  await page.request.post(`${app.url}/api/auth/login`, {
    data: { email, password: PASSWORD },
  });
  await page.goto(app.url + path);
}

async function createProgramme(title: string, weeks: number, weekdays: number[]) {
  const { program } = (
    await app.api.admin.post("/training-programs", {
      title,
      duration_weeks: weeks,
      sessions: weekdays.map((weekday) => ({ weekday, training_module_id: kicks })),
    })
  ).body;
  return program.id as number;
}

const programmeCalled = async (title: string) =>
  (await app.api.admin.get("/training-programs")).body.programs.find(
    (p: { title: string }) => p.title === title
  );

test("a programme is put together by tapping days", async ({ page }) => {
  await open(page, "hana@example.com", "/training-programs");
  await button(page, "Add").click();
  await button(page, "Save programme").click();
  await expect(page.getByRole("alert")).toHaveText("Give it a title.");
  await page.getByLabel("Title").fill("Kick block");
  await button(page, "Monday").click();
  await button(page, "Kicks + Add").click();
  await button(page, "Thursday").click();
  await button(page, "Kicks + Add").click();
  await button(page, "Kumite + Add").click();
  // The Monday is one line again.
  await expect(button(page, "Monday: Kicks")).toBeVisible();
  await expect(button(page, "Monday")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Tuesday")).toHaveAttribute("aria-pressed", "false");
  await page.getByLabel("For how many weeks").fill("2");
  await button(page, "Save programme").click();

  // Saved, and still open, with the button that starts it.
  await expect(button(page, "Start for a group or athlete")).toBeVisible();
  const week = async () => {
    const { duration_weeks, sessions } = await programmeCalled("Kick block");
    return [
      duration_weeks,
      ...sessions.map((s: { weekday: number; module_title: string }) =>
        [s.weekday, s.module_title].join(" ")
      ),
    ];
  };
  expect(await week()).toEqual([2, "1 Kicks", "4 Kicks", "4 Kumite"]);

  // From now on every change is saved as it is made.
  await button(page, "Thursday: Kicks, Kumite").click();
  await button(page, "Kicks ✓ Added").click();
  await button(page, "Saturday").click();
  await button(page, "Kicks + Add").click();
  await page.getByLabel("For how many weeks").fill("3");
  await page.getByLabel("Title").click();
  await expect.poll(week).toEqual([3, "1 Kicks", "4 Kumite", "6 Kicks"]);

  // Fourteen weeks of three are more than can be added at once.
  await page.getByLabel("For how many weeks").fill("14");
  await page.getByLabel("Title").click();
  await expect(page.getByRole("alert")).toHaveText(/^That's 42 sessions, .* fewer weeks\.$/);
});

test("started for a group, it's one row for each session", async ({ page }) => {
  await createProgramme("Group block", 2, [1, 4]);
  await open(page, "hana@example.com");
  await button(page, "Add").click();
  await button(page, /^Start a training programme/).click();
  await button(page, /^Group block/).click();

  // Next Monday, and nobody yet.
  const monday = [1, 2, 3, 4, 5, 6, 7]
    .map((days) => addDaysStr(todayStr(), days))
    .find((date) => weekdayOf(date) === 1)!;
  await expect(page.getByLabel("First day")).toHaveValue(monday);
  await button(page, "Start").click();
  await expect(page.getByRole("alert")).toHaveText("Pick who it's for.");
  await button(page, "+ Juniors").click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // With a time comes where, and an end.
  await expect(button(page, /^Where/)).toHaveCount(0);
  await page.getByLabel("Time (optional)").fill("18:00");
  await expect(page.getByLabel("Ends")).toHaveValue("19:00");
  await expect(button(page, /^Where/)).toContainText("Main hall");
  await page.getByLabel("Ends").fill("17:00");
  await button(page, "Start").click();
  await expect(page.getByRole("alert")).toHaveText("It ends before it starts.");
  await page.getByLabel("Ends").fill("19:30");
  // It says what it will add, before it does.
  await expect(page.getByText(/^4 sessions for 2 athletes, Mon .* to Thu .*\.$/)).toBeVisible();

  // "Today" is the first day, so that its rows are on the screen.
  await page.getByLabel("First day").fill(todayStr());
  await button(page, "Start").click();
  await expect(page.getByLabel("First day")).toHaveCount(0);
  const rows = await app.api.query(
    `SELECT start_date::text, start_time, end_time, v.name AS venue,
            (SELECT COUNT(*)::int FROM nk_event_athletes WHERE event_id = e.id) AS athletes
     FROM nk_events e LEFT JOIN nk_venues v ON v.id = e.venue_id ORDER BY start_date`
  );
  expect(rows).toEqual(
    programmeDates(await programmeCalled("Group block"), todayStr()).map((start_date) => ({
      start_date,
      start_time: "18:00:00",
      end_time: "19:30:00",
      venue: "Main hall",
      athletes: 2,
    }))
  );

  const row = button(page, /Kicks/).first();
  await expect(row).toContainText("2 athletes");
  await row.click();
  await expect(page.getByText("Athletes (2)")).toBeVisible();

  // Taking one off counts at once. A programme's title is each session's own.
  await button(page, "Edit").click();
  await expect(page.getByText("This is one session of a programme.")).toBeVisible();
  await button(page, "This event only").click();
  await button(page, /^Athletes \(2\)/).click();
  await button(page, "Ben Test ✓ Added").click();
  await button(page, "Close").last().click();
  await expect(row).toContainText("Mia Test");
});

test("an athlete adds a programme to their own schedule", async ({ page }) => {
  await createProgramme("Own block", 1, [2, 5]);
  await open(page, "mia@example.com", "/training-programs");
  await button(page, /^Own block/).click();
  await expect(page.getByText("Each week, for 1 week")).toBeVisible();
  await button(page, "Add to my schedule").click();
  // Only for themselves, so nobody is asked who it's for.
  await expect(page.getByText("Who", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^2 sessions, Tue .* to Fri .*\.$/)).toBeVisible();
  await button(page, "Add to my schedule").click();
  await expect(page.getByText("It's on your schedule.")).toBeVisible();
  await expect(button(page, /^Own block Started/)).toBeVisible();
  const roster = await app.api.query("SELECT athlete_id FROM nk_event_athletes");
  expect(roster).toEqual([{ athlete_id: mia }, { athlete_id: mia }]);
});

test("an athlete in a group marks a session, and moves only their own", async ({
  page,
}) => {
  const id = await createProgramme("Shared block", 1, [weekdayOf(todayStr())]);
  await app.api.admin.post(`/training-programs/${id}/enroll`, {
    athlete_ids: [mia, ben],
    start_date: todayStr(),
    start_time: "18:00",
  });
  await open(page, "mia@example.com");
  const row = button(page, /Kicks/).first();
  // Who else is coming isn't on an athlete's row.
  await expect(row).not.toContainText("athletes");
  await row.click();
  await button(page, "Done").click();
  await expect(button(page, "Done")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Edit")).toHaveCount(0);
  await page.getByRole("link", { name: "My programmes" }).click();

  await button(page, /^Shared block Started/).click();
  await button(page, /^Remove/).click();
  await button(page, /^(Delete|Remove)$/).last().click();
  await expect(page.getByText("Removed from your schedule")).toBeVisible();
  await expect(button(page, /^Shared block Started/)).toHaveCount(0);
  expect(await app.api.query("SELECT athlete_id FROM nk_event_athletes")).toEqual([
    { athlete_id: ben },
  ]);
});

test("the dates are counted as the server counts them", async () => {
  const programme = {
    duration_weeks: 2,
    sessions: [1, 4, 4].map((weekday, i) => ({
      id: i,
      weekday,
      position: 0,
      training_module_id: kumite,
      module_title: "Kumite",
      module_icon: null,
    })),
  };
  const id = await createProgramme("Counted", 2, [1, 4, 4]);
  for (const start_date of ["2099-03-02", "2099-03-04", "2099-03-08"]) {
    await app.api.admin.post(`/training-programs/${id}/enroll`, {
      athlete_ids: [mia],
      start_date,
    });
    const saved = await app.api.query(
      "SELECT start_date::text AS date FROM nk_events ORDER BY sequence_index"
    );
    expect(programmeDates(programme, start_date)).toEqual(
      saved.map((e: { date: string }) => e.date)
    );
    await app.api.query("DELETE FROM nk_events");
  }
  expect(programmeProblem(programme)).toBeNull();
  expect(programmeProblem({ ...programme, sessions: [] })).toBe("It has no sessions yet.");
});
