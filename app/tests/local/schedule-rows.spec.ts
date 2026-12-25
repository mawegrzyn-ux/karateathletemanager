import { test, expect } from "@playwright/test";
import { startApp } from "./app";

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

test("a row says when, and in words what became of the class", async ({
  page,
}) => {
  const mia = await app.createAthlete("Mia");
  const attended = await app.createEvent("Attended", mia, -1);
  const skipped = await app.createEvent("Skipped", mia, -1);
  await app.createEvent("Forgotten", mia, -1);
  await app.createEvent("Coming up", mia, 0);
  await app.createAccount("mia@example.com", [mia]);
  await app.logIn(page, "mia@example.com");
  for (const [id, status] of [
    [attended, "completed"],
    [skipped, "failed"],
  ]) {
    await page.request.patch(`${app.url}/api/events/${id}/status`, {
      data: { status },
    });
  }
  await page.reload();

  const row = (title: string) => page.getByRole("button", { name: title });
  await expect(row("Attended")).toHaveText(/Done.*18:00–19:00/);
  await expect(row("Skipped")).toHaveText(/Missed.*18:00–19:00/);
  await expect(row("Forgotten")).toHaveText(/18:00–19:00.*Not marked/);
  await expect(row("Coming up")).toHaveText(/18:00–19:00/);
  await expect(row("Coming up")).not.toHaveText(/Done|Missed|Not marked/);
});
