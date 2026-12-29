import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { startApp } from "./app";

// A coach writes a session plan as one list, and puts it on the schedule.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

const add = (page: Page) =>
  page.getByRole("button", { name: "Add", exact: true }).first();
const box = (page: Page) => page.getByLabel("Add an exercise");

async function openSessions(page: Page) {
  await app.logIn(page, "admin@example.com");
  await page.goto(`${app.url}/admin/training-modules`);
}

async function sessionCalled(title: string) {
  const { body } = await app.api.admin.get("/training-modules");
  return body.modules.find((m: { title: string }) => m.title === title);
}

test("a session is written line by line", async ({ page }) => {
  await openSessions(page);
  await add(page).click();
  await page.getByLabel("Title").fill("Kicks and stamina");
  await box(page).click();
  for (const line of [
    "Mae-geri 3x10",
    "Plank 3 × 30 s",
    "Rest 90 s",
    "Sprint 6 x 60 m",
    "Run 1 min 30 s",
    "Squats 20 reps",
    // Not an amount.
    "Heian 5",
    "10x10",
  ]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  for (const row of ["Mae-geri 3 × 10", "Rest 1 min 30 s", "Squats 20 reps", "Heian 5"]) {
    await expect(page.getByRole("button", { name: row, exact: true })).toBeVisible();
  }

  // What is written goes before the rest that is asked for next, and what
  // still stands in the box at the end is saved too.
  await page.keyboard.type("Stretching");
  await page.getByRole("button", { name: "+ Rest" }).click();
  await page.keyboard.type("Bow 5 min");
  await page.getByRole("button", { name: "Save session plan" }).click();
  await expect(page.getByRole("button", { name: "Open Kicks and stamina" })).toBeVisible();

  const none = { sets: null, reps: null, duration_seconds: null, distance_meters: null };
  expect((await sessionCalled("Kicks and stamina")).items).toMatchObject([
    { ...none, name: "Mae-geri", sets: 3, reps: 10 },
    { ...none, name: "Plank", sets: 3, duration_seconds: 30 },
    { ...none, item_type: "rest", duration_seconds: 90 },
    { ...none, name: "Sprint", sets: 6, distance_meters: 60 },
    { ...none, name: "Run", duration_seconds: 90 },
    { ...none, name: "Squats", reps: 20 },
    { ...none, name: "Heian 5" },
    { ...none, name: "10x10" },
    { ...none, name: "Stretching" },
    { ...none, item_type: "rest", duration_seconds: 60 },
    { ...none, name: "Bow", duration_seconds: 300 },
  ]);
});

test("a new session needs a title, and says so", async ({ page }) => {
  await openSessions(page);
  await add(page).click();
  await box(page).fill("Mae-geri 3x10");
  await page.getByRole("button", { name: "Save session plan" }).click();
  await expect(page.getByRole("alert")).toHaveText("Give it a title.");
  await expect(box(page)).toHaveValue("Mae-geri 3x10");
});

test("exercises are copied from another session, and changed there only", async ({
  page,
}) => {
  const first = await app.createSession("Monday kihon", [
    { item_type: "exercise", name: "Oi-zuki", sets: 3, reps: 10, explanation: "<b>Low</b>" },
    { item_type: "rest", duration_seconds: 60 },
  ]);
  const second = await app.createSession("Friday kihon", [
    { item_type: "exercise", name: "Bow" },
  ]);
  await openSessions(page);
  await page.getByRole("button", { name: "Open Friday kihon" }).click();
  await page.getByRole("button", { name: "Copy a session plan" }).click();
  await expect(page.getByRole("button", { name: /^Friday kihon/ })).toBeHidden();
  await page.getByRole("button", { name: /^Monday kihon/ }).click();
  await page.getByRole("button", { name: "Oi-zuki 3 × 10", exact: true }).click();
  await page.getByLabel("Sets").fill("5");
  await page.getByLabel("Sets").blur();

  const items = async (id: number) =>
    (await app.api.admin.get(`/training-modules/${id}`)).body.module.items;
  await expect
    .poll(async () => await items(second))
    .toMatchObject([
      { name: "Bow" },
      { name: "Oi-zuki", sets: 5, reps: 10, explanation: "<b>Low</b>" },
      { item_type: "rest", duration_seconds: 60 },
    ]);
  expect((await items(first))[0].sets).toBe(3);

  // Someone who closes it has added what they wrote.
  await box(page).fill("Shiko-dachi 2 min");
  await page.getByRole("button", { name: "Close" }).click();
  await expect
    .poll(async () => (await items(second)).at(-1))
    .toMatchObject({ name: "Shiko-dachi", duration_seconds: 120 });
});

test("each session has a button that puts it on the schedule", async ({ page }) => {
  const mia = await app.createAthlete("Mia");
  const session = await app.createSession("Grading practice", [
    { item_type: "exercise", name: "Heian Shodan" },
  ]);
  await openSessions(page);
  await page.getByRole("button", { name: "Add Grading practice to schedule" }).click();
  await expect(page.getByLabel("Title")).toHaveValue("Grading practice");
  await page.getByRole("button", { name: /^Athletes/ }).click();
  await page.getByRole("button", { name: /^Mia/ }).click();
  await page.getByRole("button", { name: "Add to schedule", exact: true }).click();
  await expect(page.getByText("It's on the schedule.")).toBeVisible();
  const { body } = await app.api.admin.get(`/events?athlete_id=${mia}`);
  expect(body.events).toMatchObject([
    { title: "Grading practice", event_type: "training", training_module_id: session },
  ]);

  // Also from the session itself.
  await page.getByRole("button", { name: "Open Grading practice" }).click();
  await page.getByRole("button", { name: "Add to schedule", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add to schedule" })).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("Grading practice");
});

test("the exercise search is there once it has been set up", async ({
  page,
  browser,
}) => {
  await openSessions(page);
  await add(page).click();
  await expect(page.getByRole("button", { name: "+ Rest" })).toBeVisible();
  const find = (on: Page) => on.getByRole("button", { name: "Find an exercise" });
  await expect(find(page)).toBeHidden();

  await app.api.admin.patch("/admin/settings/ascendapi-key", { api_key: "a key" });
  // The search itself is somebody else's. Without the service worker, or it
  // answers instead of these.
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.request.post(`${app.url}/api/auth/login`, {
    data: { email: "admin@example.com", password: PASSWORD },
  });
  const coach = await context.newPage();
  const found = { exerciseId: "a1", name: "Jump squat", imageUrl: null };
  await coach.route(/\/exercise-search\?/, (route) =>
    route.fulfill({
      json: {
        exercises: [{ ...found, bodyParts: ["Legs"], equipments: [] }],
        nextCursor: null,
        hasNextPage: false,
      },
    })
  );
  await coach.route(/\/exercise-search\/a1$/, (route) =>
    route.fulfill({
      json: { name: "Jump squat", explanation: "Land softly", video_url: null, image_url: null },
    })
  );
  await coach.goto(`${app.url}/admin/training-modules`);
  await add(coach).click();
  await box(coach).fill("squat");
  await find(coach).click();
  await expect(coach.getByPlaceholder("Search exercises...")).toHaveValue("squat");
  await coach.getByRole("button", { name: /^Jump squat/ }).click();
  await coach.getByRole("button", { name: "Jump squat", exact: true }).click();
  await expect(coach.locator("[contenteditable]").first()).toHaveText("Land softly");
  await expect(box(coach)).toHaveValue("");
  await context.close();
});
