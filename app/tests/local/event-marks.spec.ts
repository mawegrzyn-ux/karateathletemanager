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
const wholeClass = (page: Page) =>
  page.getByText("Completion", { exact: true }).locator("..");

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
  const tick = wholeClass(page).getByRole("button", { name: "Mark complete" });
  await tick.click();
  await expect(row(page)).toContainText("Done");
  await tick.click();
  await expect(row(page)).not.toContainText("Done");

  // The last exercise marks the class, without having to do that as well.
  await page.getByRole("button", { name: "Playback" }).click();
  for (const step of ["1 / 2", "2 / 2"]) {
    await expect(page.getByText(step)).toBeVisible();
    await expect(row(page)).not.toContainText("Done");
    await page.getByRole("button", { name: /Mark complete|Complete/ }).last().click();
  }
  await expect(row(page)).toContainText("Done");
  const { body } = await app.api.admin.get(`/events/${event}`);
  expect(body.event.athlete_status).toMatchObject([
    { athlete_id: athlete, status: "completed" },
  ]);
});
