import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// Exercises on screen read the way the coach wrote them: formatted, with a
// dose anyone can follow, and never as code.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

const EXERCISES = [
  { item_type: "exercise", name: "Warm-up jog", duration_seconds: 300 },
  {
    item_type: "exercise",
    name: "Oi-zuki",
    sets: 3,
    reps: 10,
    explanation:
      "<p>Step through in <b>zenkutsu-dachi</b>.</p><ol><li>Slide</li><li>Punch</li></ol>",
  },
  { item_type: "rest", duration_seconds: 60 },
  { item_type: "exercise", name: "Stance hold", sets: 3, duration_seconds: 30 },
];

// The same as in api/test/exercise-text.test.js.
const EVERY_DOSE = [
  { item_type: "exercise", name: "Warm-up jog", duration_seconds: 300 },
  { item_type: "exercise", name: "Oi-zuki", sets: 3, reps: 10 },
  { item_type: "rest", duration_seconds: 60 },
  { item_type: "exercise", name: "Stance hold", sets: 3, duration_seconds: 30 },
  { item_type: "exercise", name: "Sprints", sets: 6, distance_meters: 60 },
  { item_type: "exercise", name: "Bag work", duration_seconds: 90 },
  { item_type: "exercise", name: "Kumite walk", distance_meters: 800 },
  { item_type: "exercise", name: "Long run", duration_seconds: 5400 },
  { item_type: "exercise", name: "Push-ups", reps: 1 },
  { item_type: "exercise", name: "Kata", sets: 2 },
];

const PLAIN_NOTE =
  "Bring gloves & mitts\nand water <3\nQuestions: <p.jones@example.com>";

async function addItem(event: number, title: string, notes: string) {
  const { body } = await app.api.admin.get(`/events/${event}`);
  const { status } = await app.api.admin.post(`/events/${event}/items`, {
    item_type: "training",
    title,
    notes,
    item_date: body.event.start_date,
    start_time: "18:00",
    end_time: "18:20",
  });
  expect(status).toBe(201);
}

// The event an athlete has open, as text: what they can read of it.
const reading = (page: Page) => page.locator("body").innerText();

test("an athlete reads the exercises of a session", async ({ page }) => {
  const mia = await app.createAthlete("Mia");
  const session = await app.createSession("Kihon", EXERCISES);
  await app.createEvent("Kihon class", mia, 0, { training_module_id: session });
  await app.createAccount("mia@example.com", [mia]);
  await app.logIn(page, "mia@example.com");
  await page.getByRole("button", { name: "Kihon class" }).click();

  // The amount stands on its own on the row, and again in the exercise.
  await page.getByRole("button", { name: "Oi-zuki 3 × 10" }).click();
  await expect(page.getByRole("heading", { name: "Oi-zuki" })).toBeVisible();
  await expect(page.getByText("3 × 10", { exact: true })).toHaveCount(2);
  await expect(page.locator("b", { hasText: "zenkutsu-dachi" })).toBeVisible();
  expect(await reading(page)).not.toContain("<");
  // The times that only keep the exercises in order.
  expect(await reading(page)).not.toMatch(/18:0\d–18:0\d/);
});

test("the app and the server write a dose the same way", async ({ page }) => {
  const mia = await app.createAthlete("Mia");
  const session = await app.createSession("Every dose", EVERY_DOSE);
  const event = await app.createEvent("Every dose class", mia, 0, {
    training_module_id: session,
  });
  const { body } = await app.api.admin.get(`/events/${event}`);
  expect(body.items).toHaveLength(EVERY_DOSE.length);
  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: "Every dose class" }).click();

  // The server writes the row, the app what's inside it.
  for (const { title } of body.items) {
    const [, name, dose] = title.match(/^(Rest|.+(?= — ))(?: — | )(.+)$/);
    const row = page.getByRole("button", { name: `${name} ${dose}`, exact: true });
    await row.click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name, exact: true }).locator("..")).toContainText(dose);
    await row.click();
  }
});

test("what a coach changes on one event is what its athlete reads", async ({
  page,
}) => {
  const hana = await app.createAthlete("Hana");
  const session = await app.createSession("Kihon", EXERCISES);
  const event = await app.createEvent("Kihon class", hana, 0, {
    training_module_id: session,
  });
  const { body } = await app.api.admin.get(`/events/${event}`);
  const [warmUp, oiZuki, rest, hold] = body.items;
  for (const [item, change] of [
    [warmUp, { title: "Warm-up jog — 300s" }],
    [oiZuki, { title: "Oi-zuki — 1 × 5", notes: "Your wrist is sore: left only" }],
    [rest, { notes: "Drink something", item_type: "other" }],
    [hold, { title: "Stance hold, eyes closed", end_time: "18:30" }],
  ]) {
    const changed = await app.api.admin.patch(
      `/events/${event}/items/${item.id}`,
      change
    );
    expect(changed.status).toBe(200);
  }
  await app.createAccount("hana@example.com", [hana]);
  await app.logIn(page, "hana@example.com");
  await page.getByRole("button", { name: "Kihon class" }).click();

  const heading = page
    .getByRole("heading", { level: 3 })
    .filter({ hasNotText: "Exercises (" });
  await page.getByRole("button", { name: "Oi-zuki" }).last().click();
  await expect(heading).toHaveText("Oi-zuki — 1 × 5");
  await expect(page.getByText("Your wrist is sore: left only")).toBeVisible();
  expect(await reading(page)).not.toMatch(/3 × 10|zenkutsu-dachi/);
  await page.getByRole("button", { name: "Rest 1 min" }).last().click();
  await expect(page.getByText("Drink something")).toBeVisible();
  // A time that a coach has set, unlike the made-up ones.
  await page.getByRole("button", { name: "Stance hold" }).last().click();
  await expect(page.getByText(/–18:30/)).toBeVisible();

  await page.getByRole("button", { name: /Start session|Continue|Review session/ }).click();
  const player = page.locator(".fixed").last();
  const next = page.getByRole("button", { name: "Skip" });
  // How the server wrote "5 min" until now.
  await expect(player.getByRole("heading")).toHaveText("Warm-up jog");
  await expect(player.getByText("5 min", { exact: true })).toBeVisible();
  await next.click();
  await expect(player.getByRole("heading")).toHaveText("Oi-zuki — 1 × 5");
  await expect(player.getByText("Your wrist is sore: left only")).toBeVisible();
  expect(await player.innerText()).not.toMatch(/3 × 10|zenkutsu-dachi/);
  await next.click();
  await expect(player.getByText("Drink something")).toBeVisible();
  await next.click();
  await expect(player.getByRole("heading")).toHaveText("Stance hold, eyes closed");
  await expect(player.getByText("3 × 30 s", { exact: true })).toBeVisible();
});

test("the player calls a rest a rest, and says once how long", async ({
  page,
}) => {
  const ben = await app.createAthlete("Ben");
  const session = await app.createSession("Kihon", EXERCISES);
  await app.createEvent("Kihon class", ben, 0, { training_module_id: session });
  await app.createAccount("ben@example.com", [ben]);
  await app.logIn(page, "ben@example.com");
  await page.getByRole("button", { name: "Kihon class" }).click();
  await page.getByRole("button", { name: /Start session|Continue|Review session/ }).click();
  const next = page.getByRole("button", { name: "Skip" });

  await next.click();
  await next.click();
  const player = page.locator(".fixed").last();
  await expect(player.getByText("3 / 4")).toBeVisible();
  await expect(
    player.getByRole("heading", { name: "Rest", exact: true })
  ).toBeVisible();
  await expect(player.getByText("1 min", { exact: true })).toBeVisible();
  await next.click();
  await expect(player.getByText("3 × 30 s", { exact: true })).toBeVisible();
});

test("a session goes on where it was left", async ({ page }) => {
  const zoe = await app.createAthlete("Zoe");
  const session = await app.createSession("Kihon", EXERCISES);
  await app.createEvent("Kihon class", zoe, 0, { training_module_id: session });
  await app.createAccount("zoe@example.com", [zoe]);
  await app.logIn(page, "zoe@example.com");
  await page.getByRole("button", { name: "Kihon class" }).click();
  const player = page.locator(".fixed").last();

  await page.getByRole("button", { name: "Start session" }).click();
  await player.getByRole("button", { name: "✓ Done, next" }).click();
  await expect(player.getByText("2 / 4")).toBeVisible();
  // Going back to what is done doesn't ask for it again.
  await player.getByRole("button", { name: "Back" }).click();
  await expect(player.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await player.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Continue (1 of 4)" }).click();
  await expect(player.getByText("2 / 4")).toBeVisible();
  for (const label of ["✓ Done, next", "✓ Done, next", "✓ Done, finish"]) {
    await player.getByRole("button", { name: label }).click();
  }
  await expect(page.getByRole("button", { name: "Review session" })).toBeVisible();
});

test("a coach's notes keep their lines, and an exercise's its formatting", async ({
  page,
}) => {
  const aiko = await app.createAthlete("Aiko");
  const event = await app.createEvent("Open mat", aiko);
  for (const [title, notes] of [
    ["Sparring", PLAIN_NOTE],
    ["Oi-zuki", EXERCISES[1].explanation],
    ["Gyaku-zuki", "Elbow at 45&deg;"],
    ["Mae-geri", 'Knee <span style="color: red">first</span>'],
  ]) {
    await addItem(event, title, notes);
  }
  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: "Open mat" }).click();

  await page.getByRole("button", { name: "Sparring" }).click();
  await expect(page.getByText("18:00–18:20")).toBeVisible();
  expect(await reading(page)).toContain(PLAIN_NOTE);
  await page.getByRole("button", { name: "Oi-zuki" }).click();
  await expect(page.locator("b", { hasText: "zenkutsu-dachi" })).toBeVisible();
  expect(await reading(page)).not.toContain("<");
  await page.getByRole("button", { name: "Gyaku-zuki" }).click();
  await expect(page.getByText("Elbow at 45°")).toBeVisible();
  await page.getByRole("button", { name: "Mae-geri" }).click();
  await expect(page.getByText("Knee first", { exact: true })).toBeVisible();

  // And so when they're changed.
  await page.getByRole("button", { name: "Oi-zuki" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.locator("[contenteditable]");
  await expect(editor.locator("b")).toHaveText("zenkutsu-dachi");
  await page.getByRole("button", { name: "Duplicate / repeat" }).last().click();
  await expect(editor.locator("b")).toHaveText("zenkutsu-dachi");
  await page.getByRole("button", { name: "Sparring" }).click();
  await page.getByRole("button", { name: "Duplicate / repeat" }).last().click();
  await expect(page.getByLabel("Notes").last()).toHaveValue(PLAIN_NOTE);
});

test("nothing typed into a note is lost while an earlier save is on its way", async ({
  page,
}) => {
  const event = await app.createEvent("Notes class", await app.createAthlete("Emi"));
  await addItem(event, "Oi-zuki", "<p>Low <b>stance</b>.</p>");
  const stored = async () =>
    (await app.api.admin.get(`/events/${event}`)).body.items[0].notes.replace(
      /<[^>]*>/g,
      ""
    );
  const answers: (() => void)[] = [];
  let offline = false;
  await page.route(`**/api/events/${event}/items/*`, async (route) => {
    if (offline) return route.abort();
    const response = await route.fetch();
    await new Promise<void>((answer) => answers.push(answer));
    await route.fulfill({ response });
  });

  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: "Notes class" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Oi-zuki" }).click();
  const editor = page.locator("[contenteditable]");
  const type = async (text: string) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(text);
  };
  const leave = () => page.getByLabel("Title").last().click();

  await type(" Back straight.");
  await leave();
  await expect.poll(() => answers.length).toBe(1);
  await type(" Breathe out.");
  answers[0]();
  await page.waitForTimeout(300);
  await expect(editor).toHaveText("Low stance. Back straight. Breathe out.");
  await leave();
  await expect.poll(() => answers.length).toBe(2);
  answers[1]();
  await expect.poll(stored).toBe("Low stance. Back straight. Breathe out.");
  await page.waitForTimeout(300);

  // A save that didn't get through is tried again.
  offline = true;
  await type(" Kiai!");
  await leave();
  await page.waitForTimeout(300);
  offline = false;
  await editor.click();
  await leave();
  await expect.poll(() => answers.length).toBe(3);
  answers[2]();
  await expect.poll(stored).toBe("Low stance. Back straight. Breathe out. Kiai!");
});

test("another exercise brings its own text, unless the coach has typed one", async ({
  page,
}) => {
  const ida = await app.createAthlete("Ida");
  const session = await app.createSession("Two kicks", [
    { item_type: "exercise", name: "Yoko-geri", explanation: "<p>Hip over</p>" },
    { item_type: "exercise", name: "Ushiro-geri", explanation: "<p>Look back</p>" },
  ]);
  const event = await app.createEvent("Kicks class", ida, 0, {
    training_module_id: session,
  });
  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: "Kicks class" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.locator("[contenteditable]");
  const pick = async (exercise: string) => {
    await page.getByPlaceholder("Search exercises...").fill(exercise);
    await page.getByRole("button", { name: `${exercise} (Two kicks)` }).click();
  };

  const items = async () =>
    (await app.api.admin.get(`/events/${event}`)).body.items;

  await page.getByRole("button", { name: "Yoko-geri" }).first().click();
  await pick("Ushiro-geri");
  await expect(editor).toHaveText("Look back");

  // On a slow connection, so that each comes before the last one's answer.
  await page.route(`**/api/events/${event}/items/*`, async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ response });
  });
  const type = async (text: string) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(text);
  };
  await type("Slowly today");
  await pick("Yoko-geri");
  await expect.poll(async () => (await items())[0].title).toBe("Yoko-geri");
  await page.waitForTimeout(2000);
  await expect(editor).toHaveText("Slowly today");
  expect((await items())[0].notes).toBe("<p>Slowly today</p>");

  await page.getByRole("button", { name: "Yoko-geri" }).first().click();
  await page.getByRole("button", { name: "Ushiro-geri" }).first().click();
  await pick("Yoko-geri");
  await type("Left only");
  await page.waitForTimeout(2000);
  await expect(editor).toHaveText("Left only");
  await page.getByLabel("Title").last().click();
  await expect.poll(async () => (await items())[1].notes).toBe("<p>Left only</p>");
});

test("an explanation is saved as text, however it got there", async ({ page }) => {
  await app.createSession("Breathing", [{ item_type: "exercise", name: "Ibuki" }]);
  await app.logIn(page, "admin@example.com");
  await page.goto(`${app.url}/admin/training-modules`);
  const editor = page.locator("[contenteditable]");
  const open = async () => {
    await page.getByRole("button", { name: "Open Breathing" }).click();
    await page.getByRole("button", { name: "Ibuki", exact: true }).click();
  };

  const leave = async () => {
    const saved = page.waitForResponse((res) => res.request().method() === "PATCH");
    await page.getByLabel("Name").click();
    await saved;
  };

  await open();
  await editor.click();
  // What pasting a few words from a web page puts there.
  await page.evaluate(() =>
    document.execCommand(
      "insertHTML",
      false,
      '<cite style="font-family: Roboto">Stand tall</cite>'
    )
  );
  await leave();
  await expect(editor).toHaveText("Stand tall");
  await page.reload();
  await open();
  await expect(editor).toHaveText("Stand tall");

  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Breathe out");
  await leave();
  await page.reload();
  await open();
  expect((await editor.innerText()).split(/\n+/)).toEqual([
    "Stand tall",
    "Breathe out",
  ]);
});

test("a programme shows weekdays, not raw dates", async ({ page }) => {
  const cleo = await app.createAthlete("Cleo");
  const session = await app.createSession("Kihon", EXERCISES);
  await app.createAccount("cleo@example.com", [cleo]);
  const { body } = await app.api.admin.post("/training-programs", {
    title: "Ready for grading",
    duration_weeks: 1,
    sessions: [{ weekday: 2, training_module_id: session }],
  });
  // A Monday, and the Tuesday after it.
  const enrolled = await app.api.admin.post(
    `/training-programs/${body.program.id}/enroll`,
    { athlete_ids: [cleo], start_date: "2099-03-02" }
  );
  expect(enrolled.status).toBe(201);

  await app.logIn(page, "cleo@example.com");
  await page.goto(`${app.url}/training-programs`);
  await expect(page.getByText("Started Mon, Mar 2, 2099")).toBeVisible();
  await page.getByRole("button", { name: "Ready for grading" }).first().click();
  await expect(page.getByText("Tue, Mar 3, 2099")).toBeVisible();
});

test("done in the session is done in the list", async ({ page }) => {
  const ivo = await app.createAthlete("Ivo");
  const session = await app.createSession("Kihon", EXERCISES);
  await app.createEvent("Kihon class", ivo, 0, { training_module_id: session });
  await app.createAccount("ivo@example.com", [ivo]);
  await app.logIn(page, "ivo@example.com");
  const row = page.getByRole("button", { name: "Kihon class" });
  await row.click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(row.locator("..")).toContainText("✓");
  await page.reload();
  await expect(row.locator("..")).toContainText("✓");
  await row.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
});
