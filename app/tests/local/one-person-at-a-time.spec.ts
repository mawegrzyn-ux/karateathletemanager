import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// One phone, several people: a guardian of two children, and somebody else
// who logs in on it later. Each of them only ever sees their own schedule.

let app: Awaited<ReturnType<typeof startApp>>;
let mika: number;
let leo: number;
let mikaClass: number;

test.beforeAll(async () => {
  app = await startApp();
  mika = await app.createAthlete("Mika");
  leo = await app.createAthlete("Leo");
  const sana = await app.createAthlete("Sana");
  mikaClass = await app.createEvent("Class for Mika", mika);
  await app.createEvent("Class for Leo", leo);
  await app.createEvent("Class for Sana", sana);
  await app.createAccount("guardian@example.com", [mika, leo]);
  await app.createAccount("sana@example.com", [sana]);
});
test.afterAll(() => app?.stop());

async function expectScheduleOf(page: Page, name: string) {
  // As long as a switch may take, and well short of a second try.
  await expect(page.getByText(`Class for ${name}`)).toBeVisible({
    timeout: 2000,
  });
  await expect(page.getByText(/^Class for/)).toHaveCount(1);
}

async function switchTo(page: Page, name: string) {
  await page.getByRole("link", { name: "Athlete" }).click();
  const profile = page.getByRole("button", { name: `${name} Test` });
  await profile.click();
  await expect(profile).toContainText("Active");
  await page.getByRole("link", { name: "Back to app" }).click();
}

// Everything about a person that the app keeps on the phone, so not the
// name and icon that anyone gets.
function savedOnPhone(page: Page) {
  return page.evaluate(async () => {
    const saved = Object.keys(localStorage).filter((k) =>
      k.startsWith("nk-schedule")
    );
    for (const name of await caches.keys()) {
      if (name.includes("precache")) continue;
      for (const { url } of await (await caches.open(name)).keys()) {
        if (!url.includes("/api/public/")) saved.push(`${name}: ${url}`);
      }
    }
    return saved;
  });
}

test("switching child shows only that child's schedule", async ({
  page,
  context,
}) => {
  await app.logIn(page, "guardian@example.com");
  await expectScheduleOf(page, "Mika");

  await switchTo(page, "Leo");
  await expectScheduleOf(page, "Leo");

  // The copy for offline use is Leo's too.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline")).toBeVisible();
  await expectScheduleOf(page, "Leo");
  await context.setOffline(false);

  await switchTo(page, "Mika");
  await expectScheduleOf(page, "Mika");
});

test("switching on another phone clears this one too", async ({ page }) => {
  await app.logIn(page, "guardian@example.com");
  await page.getByRole("link", { name: "Athlete" }).click();
  const aboutMika = expect.stringContaining(`/api/athletes/${mika}/`);
  await expect.poll(() => savedOnPhone(page)).toContainEqual(aboutMika);

  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: leo },
  });
  await page.goto(`${app.url}/`);
  await expectScheduleOf(page, "Leo");
  expect(await savedOnPhone(page)).not.toContainEqual(aboutMika);
  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: mika },
  });
});

test("a mark shows the next time the schedule opens", async ({
  page,
  context,
}) => {
  await app.logIn(page, "guardian@example.com");
  const row = page.getByRole("button", { name: "Class for Mika" }).locator("..");
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("✓");

  // Made on another phone, so this one has nothing to go by but the reply.
  await page.request.patch(`${app.url}/api/events/${mikaClass}/status`, {
    data: { status: "completed" },
  });
  await page.reload();
  await expect(row).toContainText("✓");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Offline")).toBeVisible();
  await expect(row).toContainText("✓");
});

test("logging out leaves nothing behind for the next person", async ({
  page,
  context,
}) => {
  await app.logIn(page, "guardian@example.com");
  await expectScheduleOf(page, "Mika");
  expect(await savedOnPhone(page)).not.toEqual([]);

  await page.getByRole("link", { name: "More" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect.poll(() => savedOnPhone(page)).toEqual([]);

  // A reply that was still on its way gets kept after all, until the app is
  // next opened.
  await page.evaluate(async () => {
    const cache = await caches.open("api-cache");
    await cache.put("/api/athletes", new Response("{}"));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect.poll(() => savedOnPhone(page)).toEqual([]);
  await context.setOffline(false);

  await app.logIn(page, "sana@example.com");
  await expectScheduleOf(page, "Sana");
});

test("logging out works without a connection", async ({ page, context }) => {
  await app.logIn(page, "guardian@example.com");
  await page.getByRole("link", { name: "More" }).click();

  await context.setOffline(true);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect.poll(() => savedOnPhone(page)).toEqual([]);

  // Back in reach of the server, the old session isn't picked up again.
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect
    .poll(async () => {
      const me = await page.request.get(`${app.url}/api/auth/me`);
      return (await me.json()).user;
    })
    .toBeNull();
});

test("a phone that had the app before stays signed in offline", async ({
  page,
  context,
}) => {
  await app.logIn(page, "guardian@example.com");
  const person = await page.evaluate(() => {
    const person = localStorage.getItem("nk-person");
    localStorage.removeItem("nk-person");
    return person;
  });

  // The first start clears what it can't tell whose it is.
  await context.setOffline(true);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("nk-person")))
    .toBe(person);
  await page.reload();
  await expect(page.getByRole("link", { name: "More" })).toBeVisible();
});
