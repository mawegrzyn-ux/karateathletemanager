import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// The mark for a class on the schedule, in the opened class and at the coach's
// is one and the same, also when the class has exercises.

let app: Awaited<ReturnType<typeof startApp>>;
let session: number;

test.beforeAll(async () => {
  app = await startApp();
  session = await app.createSession("Basics", [
    { item_type: "exercise", name: "Oi-zuki", sets: 3, reps: 10 },
    { item_type: "exercise", name: "Mae-geri", sets: 3, reps: 10 },
  ]);
});
test.afterAll(() => app?.stop());

const row = (page: Page) => page.getByRole("button", { name: /Class$|Class.*Training/ });

async function openAsAthlete(page: Page, name: string) {
  const athlete = await app.createAthlete(name);
  const event = await app.createEvent("Class", athlete, 0, {
    training_module_id: session,
  });
  const email = `${name.toLowerCase()}@example.com`;
  await app.createAccount(email, [athlete]);
  await app.logIn(page, email);
  return { athlete, event };
}

test("a coach's tick reaches the athlete", async ({ page }) => {
  const { athlete, event } = await openAsAthlete(page, "Mia");
  await expect(row(page)).not.toContainText("Done");
  await app.api.admin.patch(`/events/${event}/athletes/${athlete}`, {
    status: "completed",
  });
  await page.reload();
  await expect(row(page)).toContainText("Done");
});

test("the row follows what the athlete marks in the class", async ({ page }) => {
  const { athlete, event } = await openAsAthlete(page, "Ben");
  await row(page).click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(row(page)).toContainText("Done");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expect(row(page)).not.toContainText("Done");

  // The last exercise marks the class, without having to do that as well.
  await page.getByRole("button", { name: "Start session" }).click();
  for (const step of ["1 / 2", "2 / 2"]) {
    await expect(page.getByText(step)).toBeVisible();
    await expect(row(page)).not.toContainText("Done");
    await page.getByRole("button", { name: /✓ Done, (next|finish)/ }).click();
  }
  await expect(row(page)).toContainText("Done");
  await expect(page.getByRole("button", { name: "Review session" })).toBeVisible();
  const { body } = await app.api.admin.get(`/events/${event}`);
  expect(body.event.athlete_status).toMatchObject([
    { athlete_id: athlete, status: "completed" },
  ]);
});

test("a whole session as one item is done after its last exercise", async ({
  page,
}) => {
  const athlete = await app.createAthlete("Lea");
  const event = await app.createEvent("Class", athlete);
  const today = (await app.api.admin.get(`/events/${event}`)).body.event.start_date;
  await app.api.admin.post(`/events/${event}/items`, {
    item_type: "training",
    title: "Warm-up session",
    item_date: today,
    start_time: "18:00",
    end_time: "18:30",
    training_module_id: session,
  });
  await app.createAccount("lea@example.com", [athlete]);
  await app.logIn(page, "lea@example.com");
  await row(page).click();
  await page.getByRole("button", { name: "Start session" }).click();
  await page.getByRole("button", { name: "✓ Done, next" }).click();
  await expect(page.getByText("2 / 2")).toBeVisible();
  // Nothing is marked yet, and going back doesn't ask for the first again.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(row(page)).not.toContainText("Done");
  await page.getByRole("button", { name: "✓ Done, finish" }).click();
  await expect(row(page)).toContainText("Done");
});

test("two quick ticks both stay", async ({ page }) => {
  await openAsAthlete(page, "Kai");
  await row(page).click();
  // The answer to the first is still on its way when the second is given.
  let answerFirst = () => {};
  const waiting = new Promise<void>((resolve) => (answerFirst = resolve));
  let first = true;
  await page.route("**/items/*/athletes/*", async (route) => {
    if (first) {
      first = false;
      await waiting;
    }
    await route.continue();
  });
  const oiZuki = page.getByRole("button", { name: /^Done: Oi-zuki/ });
  const maeGeri = page.getByRole("button", { name: /^Done: Mae-geri/ });
  await oiZuki.click();
  await maeGeri.click();
  await expect(maeGeri).toHaveAttribute("aria-pressed", "true");
  answerFirst();
  await expect(oiZuki).toHaveAttribute("aria-pressed", "true");
  await expect(maeGeri).toHaveAttribute("aria-pressed", "true");
});

test("a coach marks each person in one row", async ({ page }) => {
  const names = ["Ada", "Bo"];
  const ids = await Promise.all(names.map((name) => app.createAthlete(name)));
  const event = await app.createEvent("Register class", ids[0], 0, {
    training_module_id: session,
  });
  await app.api.admin.put(`/events/${event}/athletes`, { athlete_ids: ids });
  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: /Register class/ }).click();
  const missed = page.getByRole("button", { name: "Missed: Bo Test" });
  const done = page.getByRole("button", { name: "Done: Ada Test" });
  // Marking one person doesn't move the next from under the thumb.
  await expect(missed).toBeVisible();
  await page.waitForTimeout(400);
  const before = [await done.boundingBox(), await missed.boundingBox()];
  await missed.click();
  await expect(missed).toHaveAttribute("aria-pressed", "true");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
  expect([await done.boundingBox(), await missed.boundingBox()]).toEqual(before);

  await page.getByRole("button", { name: "Add a note: Bo Test" }).click();
  await page.getByLabel("Note: Bo Test").fill("Ill");
  await page.getByLabel("Note: Bo Test").blur();
  // Following along is for whoever trains.
  await expect(page.getByRole("button", { name: "Start session" })).toHaveCount(0);
  await expect
    .poll(async () => (await app.api.admin.get(`/events/${event}`)).body.event.athlete_status)
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ athlete_id: ids[0], status: "completed" }),
        expect.objectContaining({ athlete_id: ids[1], status: "failed", notes: "Ill" }),
      ])
    );
});
