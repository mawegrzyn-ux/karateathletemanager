import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// A coach changes a session in the library; the athletes it is scheduled for
// see the change, with everything else still in place.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

const PICTURE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=";
const PUNCH = {
  item_type: "exercise",
  name: "Oi-zuki",
  sets: 3,
  reps: 10,
  image_url: PICTURE,
};
const HOLD = {
  item_type: "exercise",
  name: "Stance hold",
  sets: 3,
  duration_seconds: 30,
};
const REST = {
  item_type: "rest",
  duration_seconds: 60,
  explanation: "Water, and shake out the shoulders",
};

// What the library has now.
async function exercisesOf(session: number) {
  const { body } = await app.api.admin.get(`/training-modules/${session}`);
  return body.module.items;
}

const saved = (page: Page) =>
  page.waitForResponse((res) => res.request().method() === "PATCH");

// What the page asks the API to change, from here on.
function changesFrom(page: Page) {
  const sent: unknown[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET") sent.push(req.postDataJSON());
  });
  return sent;
}

async function openSession(page: Page, title: string) {
  await page.goto(`${app.url}/admin/training-modules`);
  await page.getByRole("button", { name: `Open ${title}` }).click();
}

// Back to the list, from an exercise or from the list of them.
async function closeSession(page: Page) {
  const close = page.getByRole("button", { name: "Close" });
  await expect(async () => {
    if (await close.isVisible()) await close.click();
    await expect(close).toBeHidden({ timeout: 500 });
  }).toPass();
}

// Through every step there is, and into and out of every field.
async function lookAround(page: Page) {
  const next = page.getByRole("button", { name: "Next" });
  for (;;) {
    for (const field of await page.locator("input:visible, [contenteditable]").all()) {
      await field.focus();
      await field.blur();
    }
    if (!(await next.isVisible()) || (await next.isDisabled())) break;
    await next.click();
  }
  await page.getByRole("button", { name: "Done" }).click();
}

async function drag(page: Page, row: string, onto: string) {
  const handle = (name: string) =>
    page.getByRole("button", { name: `Drag to reorder ${name}`, exact: true });
  await handle(row).hover();
  const { y } = (await handle(onto).boundingBox())!;
  const { x, height } = (await handle(row).boundingBox())!;
  await page.mouse.down();
  await page.waitForTimeout(700); // a long press
  await page.mouse.move(x + 10, y + height / 2, { steps: 10 });
  await page.mouse.up();
}

test("a changed exercise shows on the athlete's event, picture and all", async ({
  page,
  browser,
}) => {
  const mia = await app.createAthlete("Mia");
  const session = await app.createSession("Kihon", [PUNCH, HOLD, REST]);
  await app.createEvent("Kihon class", mia, 0, { training_module_id: session });
  await app.createEvent("Last class", mia, -1, { training_module_id: session });
  await app.createAccount("mia@example.com", [mia]);
  const next = page.getByRole("button", { name: "Next" });

  await app.logIn(page, "admin@example.com");
  await openSession(page, "Kihon");
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await next.click();
  await next.click();
  await page.getByLabel("Reps").fill("12");
  let save = saved(page);
  await page.getByLabel("Sets").click();
  await save;

  // The editor asks for sets and reps here: it shows the time as well, and
  // leaves it alone when the name changes.
  await page.getByRole("button", { name: "Done" }).click();
  await page
    .getByRole("button", { name: "Stance hold — 3 × 30 s", exact: true })
    .click();
  await page.getByLabel("Name").fill("Low stance");
  save = saved(page);
  await next.click();
  await save;
  await next.click();
  await expect(page.getByLabel("Duration (seconds)")).toHaveValue("30");
  await page.getByRole("button", { name: "Done" }).click();

  // A rest has a note, too.
  await page.getByRole("button", { name: "Rest 1 min", exact: true }).click();
  await page.getByLabel("Duration (seconds)").fill("90");
  save = saved(page);
  await page.getByRole("button", { name: "Done" }).click();
  await save;
  const [, hold, rest] = await exercisesOf(session);
  expect(hold).toMatchObject({ ...HOLD, name: "Low stance", reps: null });
  expect(rest).toMatchObject({ ...REST, duration_seconds: 90 });

  const athlete = await (await browser.newContext()).newPage();
  await app.logIn(athlete, "mia@example.com");
  await athlete.getByRole("button", { name: "Kihon class" }).click();
  for (const row of ["Oi-zuki 3 × 12", "Low stance 3 × 30 s", "Rest 1 min 30 s"]) {
    await expect(athlete.getByRole("button", { name: row, exact: true })).toBeVisible();
  }
  await athlete.getByRole("button", { name: /Start session|Continue|Review session/ }).click();
  await expect(athlete.getByRole("heading", { name: "Oi-zuki" })).toBeVisible();
  const player = athlete.locator(".fixed").last();
  await expect(player.getByText("3 × 12", { exact: true })).toBeVisible();
  const picture = athlete.locator(`img[src="${PICTURE}"]`).last();
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

  // What they did yesterday stays what it was.
  await athlete.goto(app.url);
  await athlete.getByRole("button", { name: "Last class" }).click();
  await expect(athlete.getByText("Oi-zuki — 3 × 10")).toBeVisible();
  await athlete.getByRole("button", { name: /Start session|Continue|Review session/ }).click();
  await expect(
    athlete.getByRole("heading", { name: "Oi-zuki — 3 × 10" })
  ).toBeVisible();
  await expect(athlete.getByText("3 × 12")).toBeHidden();
  await athlete.context().close();
});

test("an exercise that has just been added is the same one from then on", async ({
  page,
}) => {
  const session = await app.createSession("Kicks", [PUNCH]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Kicks");

  // A very slow connection: no answer arrives before all of it is done.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/items/*", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "+ Add activity" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Name").fill("Mae-geri");
  await page.locator("[contenteditable]").click();
  await page.keyboard.type("Knee first");
  await page.getByLabel("Name").click();

  // Closed and opened again in the meantime, too.
  await closeSession(page);
  await page.getByRole("button", { name: "Open Kicks" }).click();
  await page.getByRole("button", { name: "Mae-geri", exact: true }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Sets").fill("4");
  await page.getByLabel("Sets").blur();

  await expect.poll(async () => (await exercisesOf(session)).at(-1).sets).toBe(4);
  expect(await exercisesOf(session)).toMatchObject([
    PUNCH,
    { name: "Mae-geri", explanation: "Knee first" },
  ]);
  answer();
});

test("new exercises arrive once and in order over a bad connection", async ({
  page,
  context,
}) => {
  const session = await app.createSession("Far away", [PUNCH]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Far away");
  const add = async (name: string) => {
    await page.getByRole("button", { name: "+ Add activity" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Done" }).click();
  };

  // The server gets these, but its answers are lost.
  let lost = true;
  await page.route("**/items/*", async (route) => {
    if (!lost) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await add("Mae-geri");
  await expect(page.getByText("Something went wrong")).toBeVisible();
  lost = false;
  // These don't get anywhere.
  await context.setOffline(true);
  for (const name of ["Yoko-geri", "Ushiro-geri", "Ura-mawashi-geri"]) {
    await add(name);
  }
  await context.setOffline(false);
  await add("Mawashi-geri");

  const names = async () =>
    (await exercisesOf(session)).map((e: { name: string }) => e.name);
  await expect
    .poll(names)
    .toEqual([
      "Oi-zuki",
      "Mae-geri",
      "Yoko-geri",
      "Ushiro-geri",
      "Ura-mawashi-geri",
      "Mawashi-geri",
    ]);
});

test("what failed is sent again as it is by then", async ({ page }) => {
  const session = await app.createSession("Hiccups", [PUNCH, HOLD, REST]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Hiccups");
  const types = async () =>
    (await exercisesOf(session)).map((e: Record<string, unknown>) => e.name);
  const setTitle = async (title: string) => {
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Title").blur();
  };

  // The server trips over the first.
  await page.route("**/items/*", (route) =>
    route.fulfill({
      status: 500,
      json: { error: { message: "Internal server error" } },
    })
  );
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByLabel("Name").fill("Gyaku-zuki");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Internal server error")).toBeVisible();
  await page.unroute("**/items/*");
  await setTitle("Hiccup");
  await expect.poll(types).toEqual(["Gyaku-zuki", "Stance hold", null]);

  // An order that fails when there's a newer one already.
  let fail = () => {};
  await page.route(
    "**/item-order",
    async (route) => {
      await new Promise<void>((resolve) => (fail = resolve));
      await route.abort();
    },
    { times: 1 }
  );
  await drag(page, "Rest 1 min", "Gyaku-zuki — 3 × 10");
  await drag(page, "Stance hold — 3 × 30 s", "Rest 1 min");
  await expect.poll(types).toEqual(["Stance hold", null, "Gyaku-zuki"]);
  fail();
  await expect(page.getByText("Something went wrong")).toBeVisible();
  const again = page.waitForResponse("**/item-order");
  await setTitle("No more hiccups");
  await again;
  expect(await types()).toEqual(["Stance hold", null, "Gyaku-zuki"]);
});

test("the last change counts, also when an earlier one arrives after it", async ({
  page,
}) => {
  const session = await app.createSession("Rush", [PUNCH, HOLD, REST]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Rush");
  const names = async () =>
    (await exercisesOf(session)).map((e: Record<string, unknown>) => e.name);
  // Holds the next one of these requests back until the function it returns is
  // called.
  const holdUp = async (requests: string) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let next = true;
    await page.route(requests, async (route) => {
      if (!next) return route.fallback();
      next = false;
      await released;
      await route.continue();
    });
    return async () => {
      const arrived = page.waitForResponse(requests);
      release();
      await arrived;
      await page.waitForTimeout(500); // what the app does then
    };
  };

  let release = await holdUp("**/items/*");
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByLabel("Name").fill("Gyaku-zuki");
  await page.getByLabel("Name").blur();
  await page.getByLabel("Name").fill("Uraken");
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(names).toEqual(["Uraken", "Stance hold", null]);
  await release();
  expect(await names()).toEqual(["Uraken", "Stance hold", null]);

  release = await holdUp("**/item-order");
  await drag(page, "Rest 1 min", "Uraken — 3 × 10");
  await drag(page, "Stance hold — 3 × 30 s", "Rest 1 min");
  await expect.poll(names).toEqual(["Stance hold", null, "Uraken"]);
  await release();
  expect(await names()).toEqual(["Stance hold", null, "Uraken"]);

  // Two are added, and the first is removed again. The request about the second
  // brings the first along too, in case it got lost.
  const releaseSecond = await holdUp("**/items/*");
  release = await holdUp("**/items/*"); // the newest route gets the first one
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "+ Add activity" }).click();
    await page.getByRole("button", { name: "Done" }).click();
  }
  const removed = page.waitForResponse(
    (response) => response.request().method() === "DELETE"
  );
  await page.getByRole("button", { name: /^Remove Untitled/ }).first().click();
  await removed;
  await release();
  expect(await names()).toEqual(["Stance hold", null, "Uraken"]);
  await releaseSecond();
  expect(await names()).toEqual(["Stance hold", null, "Uraken", null]);
});

test("an exercise that was a rest for a moment keeps its name", async ({ page }) => {
  const session = await app.createSession("Mis-tap", [PUNCH]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Mis-tap");
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByRole("button", { name: "Back" }).click();
  const type = async () => (await exercisesOf(session))[0].item_type;
  await page.getByLabel("Type").selectOption("rest");
  await expect.poll(type).toBe("rest");
  await page.getByLabel("Type").selectOption("exercise");
  await expect.poll(type).toBe("exercise");
  expect((await exercisesOf(session))[0]).toMatchObject(PUNCH);
});

test("a coach saves what they change, and nothing else", async ({ page }) => {
  const session = await app.createSession("Two coaches", [PUNCH, HOLD, REST]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Two coaches");
  const sent = changesFrom(page);

  // Another coach is busy with the same session.
  const [punch, hold, rest] = await exercisesOf(session);
  const path = `/training-modules/${session}`;
  await app.api.admin.patch(`${path}/items/${punch.id}`, { sets: 5 });
  await app.api.admin.patch(`${path}/items/${hold.id}`, { duration_seconds: 45 });
  await app.api.admin.patch(path, { explanation: "Before every class" });
  await app.api.admin.patch(`${path}/items/new-1`, {
    ...PUNCH,
    name: "Gyaku-zuki",
    added: ["new-1"],
  });

  // Looking through all of it changes nothing.
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await lookAround(page);
  expect(sent).toEqual([]);

  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByLabel("Name").fill("Oi-zuki chudan");
  await page.getByRole("button", { name: "Done" }).click();
  await drag(page, "Rest 1 min", "Oi-zuki chudan — 3 × 10");
  await expect.poll(async () => (await exercisesOf(session))[0].id).toBe(rest.id);
  await page.getByLabel("Title").fill("One coach");
  await page.getByLabel("Title").blur();
  await expect.poll(() => sent.length).toBe(3);

  expect(sent).toEqual([
    { name: "Oi-zuki chudan" },
    { item_ids: [rest.id, punch.id, hold.id] },
    { title: "One coach" },
  ]);
  const { module } = (await app.api.admin.get(path)).body;
  expect(module).toMatchObject({
    title: "One coach",
    explanation: "Before every class",
    items: [
      { ...REST, id: rest.id },
      { ...PUNCH, name: "Oi-zuki chudan", sets: 5 },
      { ...HOLD, duration_seconds: 45 },
      { ...PUNCH, name: "Gyaku-zuki" },
    ],
  });

  // An exercise the other coach has taken out can't be changed any more.
  await app.api.admin.del(`${path}/items/${hold.id}`);
  await page
    .getByRole("button", { name: "Remove Oi-zuki chudan — 3 × 10" })
    .click();
  await page
    .getByRole("button", { name: "Stance hold — 3 × 30 s", exact: true })
    .click();
  await page.getByLabel("Name").fill("Low stance");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(
    page.getByText("This exercise is no longer in the session")
  ).toBeVisible();
  await expect
    .poll(async () => (await exercisesOf(session)).map((e: { name: string }) => e.name))
    .toEqual([null, "Gyaku-zuki"]);
});

test("a picture goes to the exercise it was picked for", async ({ page }) => {
  const session = await app.createSession("Uploads", [
    { ...PUNCH, image_url: null },
    HOLD,
  ]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Uploads");
  let answer = () => {};
  await page.route("**/api/uploads", async (route) => {
    await new Promise<void>((resolve) => (answer = resolve));
    await route.fulfill({ status: 201, json: { url: PICTURE } });
  });
  async function pickPictureFor(exercise: string) {
    await page.getByRole("button", { name: exercise, exact: true }).click();
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Next" }).click();
    }
    const upload = page.waitForRequest("**/api/uploads");
    await page.locator('input[type="file"][accept*="image"]').last().setInputFiles({
      name: "picture.gif",
      mimeType: "image/gif",
      buffer: Buffer.from(PICTURE.split(",")[1], "base64"),
    });
    await upload;
    await page.getByRole("button", { name: "Done" }).click();
  }
  const pictures = async () =>
    (await exercisesOf(session)).map((e: Record<string, unknown>) => [
      e.name,
      e.image_url,
    ]);

  // The coach goes on with other things while it is on its way.
  await pickPictureFor("Oi-zuki — 3 × 10");
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByLabel("Name").fill("Oi-zuki chudan");
  await page.getByRole("button", { name: "Done" }).click();
  await drag(page, "Stance hold — 3 × 30 s", "Oi-zuki chudan — 3 × 10");
  answer();
  await expect
    .poll(pictures)
    .toEqual([["Stance hold", null], ["Oi-zuki chudan", PICTURE]]);
  await expect(
    page.getByRole("button", { name: "Oi-zuki chudan — 3 × 10", exact: true })
  ).toBeVisible();

  // Or is done with the session.
  await pickPictureFor("Stance hold — 3 × 30 s");
  await closeSession(page);
  answer();
  await expect
    .poll(pictures)
    .toEqual([["Stance hold", PICTURE], ["Oi-zuki chudan", PICTURE]]);
});

test("an amount that can't be saved says why and goes back", async ({ page }) => {
  const session = await app.createSession("Amounts", [PUNCH]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Amounts");
  const sent = changesFrom(page);
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  const sets = page.getByLabel("Sets");
  for (const amount of ["60", "2.5", "0"]) {
    await sets.fill(amount);
    await sets.blur();
    await expect(
      page.getByText("Sets must be a whole number between 1 and 50")
    ).toBeVisible();
    await expect(sets).toHaveValue("3");
  }
  expect(sent).toEqual([]);
  await sets.fill("");
  await sets.blur();
  await expect.poll(async () => (await exercisesOf(session))[0].sets).toBeNull();
});

test("changes made without a connection arrive with the next one", async ({
  page,
  context,
}) => {
  const session = await app.createSession("Basement dojo", [PUNCH, HOLD]);
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Basement dojo");

  await context.setOffline(true);
  await page.getByRole("button", { name: "Oi-zuki — 3 × 10", exact: true }).click();
  await page.getByLabel("Name").fill("Oi-zuki chudan");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Something went wrong")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Reps").fill("12");
  await page.getByRole("button", { name: "Done" }).click();
  // One that stays, and one that is taken out again.
  for (const name of ["Mae-geri", "Ushiro-geri"]) {
    await page.getByRole("button", { name: "+ Add activity" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Done" }).click();
  }
  await drag(page, "Mae-geri", "Stance hold — 3 × 30 s");
  await page.getByRole("button", { name: "Remove Ushiro-geri" }).click();
  await context.setOffline(false);
  await page.getByLabel("Title").fill("Upstairs");
  await page.getByLabel("Title").blur();

  await expect
    .poll(async () =>
      (await exercisesOf(session)).map((e: Record<string, unknown>) => [
        e.name,
        e.reps,
      ])
    )
    .toEqual([
      ["Oi-zuki chudan", 12],
      ["Mae-geri", null],
      ["Stance hold", null],
    ]);
});

test("a session in use can't be deleted, or lose its title", async ({ page }) => {
  const ben = await app.createAthlete("Ben");
  const session = await app.createSession("Kata basics", [PUNCH]);
  await app.createEvent("Kata class", ben, 0, { training_module_id: session });
  await app.logIn(page, "admin@example.com");
  await openSession(page, "Kata basics");

  const title = page.getByLabel("Title");
  await title.fill("");
  await title.blur();
  await expect(page.getByText("Title is required")).toBeVisible();
  await expect(title).toHaveValue("Kata basics");

  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).last().click();
  await expect(
    page.getByText("Used by 1 upcoming event. Archive it instead.")
  ).toBeVisible();
  expect(await exercisesOf(session)).toHaveLength(1);
});
