const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi } = require("./helpers/api");

// Changing a session plan in the library, and what that does to the
// events it is on already.

let api;
let clubId;
let athleteId;
let today;

before(async () => {
  api = await startApi();
  clubId = (await done(api.admin.post("/admin/clubs", { name: "Test club" })))
    .club.id;
  athleteId = (
    await done(
      api.admin.post("/athletes", { first_name: "Mia", last_name: "Test" })
    )
  ).athlete.id;
  [{ today }] = await api.query("SELECT CURRENT_DATE::text AS today");
});
after(() => api?.stop());

// Setting up isn't what's being tested, so it either works or stops here.
async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

const PUNCH = {
  item_type: "exercise",
  name: "Oi-zuki",
  explanation: "<p>Low <b>stance</b></p>",
  image_url: "https://example.com/oi-zuki.jpg",
  sets: 3,
  reps: 10,
};
const HOLD = {
  item_type: "exercise",
  name: "Stance hold",
  sets: 3,
  duration_seconds: 30,
};
const REST = { item_type: "rest", duration_seconds: 60, explanation: "Water" };

const createSession = async (...items) =>
  (await done(api.admin.post("/training-modules", { title: "Kihon", items })))
    .module;

const change = async (session, item, fields) =>
  (
    await done(
      api.admin.patch(`/training-modules/${session.id}/items/${item.id}`, fields)
    )
  ).item;

const exercisesOf = async (session) =>
  (await done(api.admin.get(`/training-modules/${session.id}`))).module.items;

async function schedule(date, fields) {
  const { event } = await done(
    api.admin.post("/events", {
      title: "Class",
      event_type: "training",
      club_id: clubId,
      start_date: date,
      end_date: date,
      athlete_ids: [athleteId],
      ...fields,
    })
  );
  return event.id;
}

const itemsOf = async (eventId) =>
  (await done(api.admin.get(`/events/${eventId}`))).items;

const ids = (items) => items.map((item) => item.id);
const links = (items) => items.map((item) => item.training_module_item_id);
const titles = (items) => items.map((item) => item.title);

test("a change to a session reaches the events it is on", async () => {
  const session = await createSession(PUNCH, HOLD, REST);
  const now = await schedule(today, { training_module_id: session.id });
  const past = await schedule("2020-01-07", { training_module_id: session.id });

  const [punch, hold, rest] = session.items;
  const explanation = "<p>Low stance, hips square</p>";
  const saved = await change(session, punch, { reps: 12, explanation });
  assert.equal(saved.reps, 12);
  // Only what was sent, and only there.
  assert.deepEqual(await exercisesOf(session), [
    { ...punch, reps: 12, explanation },
    hold,
    rest,
  ]);

  const items = await itemsOf(now);
  assert.deepEqual(links(items), ids(session.items));
  assert.deepEqual(titles(items), [
    "Oi-zuki — 3 × 12",
    "Stance hold — 3 × 30 s",
    "Rest 1 min",
  ]);
  assert.deepEqual(
    items.map((item) => item.notes),
    [explanation, null, "Water"]
  );

  // What has been done already keeps its words.
  const [old] = await itemsOf(past);
  assert.equal(old.training_module_item_id, punch.id);
  assert.equal(old.title, "Oi-zuki — 3 × 10");
  assert.equal(old.notes, PUNCH.explanation);
});

test("a coach's own words on an event stay", async () => {
  const session = await createSession(PUNCH, HOLD);
  const eventId = await schedule(today, { training_module_id: session.id });
  const [first, second] = await itemsOf(eventId);
  await done(
    api.admin.patch(`/events/${eventId}/items/${first.id}`, {
      title: "Oi-zuki, slowly",
    })
  );
  await done(
    api.admin.patch(`/events/${eventId}/items/${second.id}`, {
      notes: "Eyes closed",
    })
  );

  const [punch, hold] = session.items;
  await change(session, punch, { reps: 12, explanation: "Hips square" });
  await change(session, hold, { duration_seconds: 45, explanation: "Knees out" });
  assert.deepEqual(
    (await itemsOf(eventId)).map((item) => [item.title, item.notes]),
    [
      ["Oi-zuki, slowly", "Hips square"],
      ["Stance hold — 3 × 45 s", "Eyes closed"],
    ]
  );
});

test("an exercise that becomes a rest does so on the event", async () => {
  const session = await createSession(PUNCH, HOLD);
  const eventId = await schedule(today, { training_module_id: session.id });
  await change(session, session.items[1], { item_type: "rest", sets: null });
  const [, rest] = await itemsOf(eventId);
  assert.equal(rest.item_type, "rest");
  assert.equal(rest.title, "Rest 30 s");
});

test("titles from before doses were spelled out are brought up to date", async () => {
  const session = await createSession(
    PUNCH,
    HOLD,
    REST,
    { item_type: "exercise", name: "Warm-up jog", duration_seconds: 300 },
    { item_type: "exercise", name: "Sprint", distance_meters: 60 }
  );
  const eventId = await schedule(today, { training_module_id: session.id });
  const items = await itemsOf(eventId);
  const before = [
    "Oi-zuki — 3 × 10",
    "Stance hold",
    "Rest 60s",
    "Warm-up jog — 300s",
    "Sprint — 60m",
  ];
  for (const [i, title] of before.entries()) {
    await api.query("UPDATE nk_event_items SET title = $1 WHERE id = $2", [
      title,
      items[i].id,
    ]);
  }

  for (const item of session.items) await change(session, item, {});
  assert.deepEqual(titles(await itemsOf(eventId)), [
    "Oi-zuki — 3 × 10",
    // A coach can have shortened it to just the name.
    "Stance hold",
    "Rest 1 min",
    "Warm-up jog — 5 min",
    "Sprint — 60 m",
  ]);
});

test("only an exercise that is taken out comes off the event, and leaves its text", async () => {
  const session = await createSession(PUNCH, HOLD, REST);
  const eventId = await schedule(today, { training_module_id: session.id });
  const [punch, hold, rest] = session.items;
  const path = `/training-modules/${session.id}`;
  const kick = await change(session, { id: "new-1" }, {
    added: ["new-1"],
    name: "Mae-geri",
    sets: 2,
    reps: 10,
  });
  assert.deepEqual(ids(await exercisesOf(session)), [
    punch.id,
    hold.id,
    rest.id,
    kick.id,
  ]);
  await done(api.admin.del(`${path}/items/${punch.id}`));
  // From someone who hasn't seen the new one yet, and still has the old one.
  await done(
    api.admin.put(`${path}/item-order`, { item_ids: [rest.id, punch.id, hold.id] })
  );
  assert.deepEqual(ids(await exercisesOf(session)), [rest.id, hold.id, kick.id]);

  const items = await itemsOf(eventId);
  assert.deepEqual(links(items), [null, hold.id, rest.id]);
  assert.equal(items[0].title, "Oi-zuki — 3 × 10");
  assert.equal(items[0].notes, PUNCH.explanation);
});

test("new exercises arrive once and in order, whatever gets there first", async () => {
  const session = await createSession(PUNCH);
  const path = `/training-modules/${session.id}`;
  const added = ["new-a", "new-b", "new-c", "new-d"];
  // The answer to the first got lost, so it's asked again.
  for (let i = 0; i < 2; i++) {
    await change(session, { id: "new-c" }, { added, name: "Yoko-geri" });
  }
  await Promise.all([
    change(session, { id: "new-b" }, { added, name: "Mawashi-geri" }),
    change(session, { id: "new-a" }, { added, item_type: "rest" }),
  ]);
  await done(api.admin.del(`${path}/items/new-d`));
  const names = async () => (await exercisesOf(session)).map((it) => it.name);
  assert.deepEqual(await names(), ["Oi-zuki", null, "Mawashi-geri", "Yoko-geri"]);

  await done(
    api.admin.put(`${path}/item-order`, {
      added: ["new-e"],
      item_ids: ["new-c", "new-e", session.items[0].id, "new-a", "new-b"],
    })
  );
  assert.deepEqual(await names(), [
    "Yoko-geri",
    null,
    "Oi-zuki",
    null,
    "Mawashi-geri",
  ]);
  // The same name from another app is another exercise.
  const other = await createSession(PUNCH);
  await change(other, { id: "new-a" }, { added: ["new-a"], name: "Uraken" });
  assert.equal((await exercisesOf(other)).length, 2);
});

test("changes by two coaches at the same moment both count", async () => {
  const session = await createSession(PUNCH);
  const eventId = await schedule(today, { training_module_id: session.id });
  const [punch] = session.items;
  await Promise.all([
    change(session, punch, { reps: 12 }),
    change(session, punch, { sets: 5 }),
    change(session, punch, { explanation: "Hips square" }),
  ]);
  const [{ title, notes }] = await itemsOf(eventId);
  assert.deepEqual([title, notes], ["Oi-zuki — 5 × 12", "Hips square"]);
});

test("a change while a programme is being assigned reaches everyone on it", async () => {
  const session = await createSession(PUNCH);
  const { program } = await done(
    api.admin.post("/training-programs", {
      title: "Ready for grading",
      duration_weeks: 20,
      sessions: [{ weekday: 2, training_module_id: session.id }],
    })
  );
  const athletes = [];
  for (let i = 0; i < 12; i++) {
    const { athlete } = await done(
      api.admin.post("/athletes", { first_name: "Kai", last_name: `No ${i}` })
    );
    athletes.push(athlete.id);
  }
  // The change comes while the sessions are on their way to the schedule.
  const adding = async () =>
    (
      await api.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND query LIKE '%INSERT INTO nk_event_items%'
           AND pid <> pg_backend_pid()`
      )
    ).length > 0;
  const assigned = done(
    api.admin.post(`/training-programs/${program.id}/enroll`, {
      athlete_ids: athletes,
      start_date: "2099-01-05",
    })
  );
  let over = false;
  assigned.then(() => (over = true));
  while (!over && !(await adding()));
  await change(session, session.items[0], { reps: 12 });
  await assigned;
  assert.deepEqual(
    await api.query(
      `SELECT title, COUNT(*)::int FROM nk_event_items
       WHERE training_module_item_id = $1 GROUP BY title`,
      [session.items[0].id]
    ),
    [{ title: "Oi-zuki — 3 × 12", count: 20 }]
  );
});

test("an app from before the update is told so, and changes nothing", async () => {
  const session = await createSession(PUNCH, REST);
  const { status, body } = await api.admin.patch(
    `/training-modules/${session.id}`,
    { items: session.items.map(({ id, ...item }) => ({ ...item, sets: 5 })) }
  );
  assert.equal(status, 409);
  assert.match(body.error.message, /^Not saved: the app has been updated/);
  assert.deepEqual(await exercisesOf(session), session.items);
});

test("an exercise can't be reached through another session", async () => {
  const session = await createSession(PUNCH);
  const other = await createSession(HOLD);
  const path = `/training-modules/${session.id}`;
  const [hold] = other.items;
  const { status, body } = await api.admin.patch(`${path}/items/${hold.id}`, {
    name: "Taken over",
  });
  assert.equal(status, 404);
  assert.equal(body.error.message, "This exercise is no longer in the session plan");
  await done(api.admin.del(`${path}/items/${hold.id}`));
  await done(api.admin.put(`${path}/item-order`, { item_ids: [hold.id] }));
  assert.deepEqual(await exercisesOf(other), other.items);
  assert.deepEqual(await exercisesOf(session), session.items);
});

test("a change that is refused changes nothing", async () => {
  const session = await createSession(PUNCH);
  const path = `/training-modules/${session.id}`;
  for (const [request, message] of [
    [
      api.admin.patch(`${path}/items/${session.items[0].id}`, { name: "New", sets: 60 }),
      "sets must be a whole number between 1 and 50",
    ],
    [
      api.admin.patch(`${path}/items/${session.items[0].id}`, { item_type: "warm-up" }),
      "Each item needs a valid item_type",
    ],
    [
      api.admin.patch(`${path}/items/new-1`, { added: ["1"] }),
      "added must be an array of keys",
    ],
    [
      api.admin.patch(`${path}/items/new-1`, {
        added: ["new-1"],
        video_url: "x".repeat(501),
      }),
      "This can't be saved as it is",
    ],
    [api.admin.patch(path, { type_id: 999999 }), "This can't be saved as it is"],
    [
      api.admin.post("/training-modules", { title: "New", items: [{ sets: 3 }] }),
      "Each item needs a valid item_type",
    ],
    [api.admin.put(`${path}/item-order`, {}), "item_ids must be an array of ids"],
  ]) {
    const { status, body } = await request;
    assert.equal(status, 400);
    assert.equal(body.error.message, message);
  }
  assert.deepEqual(await exercisesOf(session), session.items);

  for (const request of [
    api.admin.patch("/training-modules/0", { title: "New" }),
    api.admin.patch("/training-modules/0/items/new-1", { added: ["new-1"] }),
    api.admin.patch(`${path}/items/new-1`, { name: "New" }),
    api.admin.patch(`${path}/items/abc`, { name: "New" }),
    api.admin.del("/training-modules/0/items/0"),
  ]) {
    assert.equal((await request).status, 404);
  }
});

test("a session in use can't be deleted", async () => {
  const session = await createSession(PUNCH);
  const remove = () => api.admin.del(`/training-modules/${session.id}`);
  const refusal = async () => {
    const { status, body } = await remove();
    assert.equal(status, 409);
    return body.error.message;
  };

  // The three ways an event can use a session, and one that is over.
  const events = [
    await schedule(today, { training_module_id: session.id }),
    await schedule("2099-01-06"),
    await schedule("2099-01-07"),
  ];
  await schedule("2020-01-07", { training_module_id: session.id });
  for (const [i, link] of [
    [1, { training_module_id: session.id }],
    [2, { training_module_item_id: session.items[0].id }],
  ]) {
    await done(
      api.admin.post(`/events/${events[i]}/items`, {
        item_type: "training",
        title: "Main part",
        item_date: `2099-01-0${5 + i}`,
        start_time: "18:00",
        end_time: "18:30",
        ...link,
      })
    );
  }
  assert.equal(
    await refusal(),
    "Used by 3 upcoming events. Archive it instead."
  );

  const { program } = await done(
    api.admin.post("/training-programs", {
      title: "Ready for grading",
      duration_weeks: 1,
      sessions: [
        { weekday: 2, training_module_id: session.id },
        { weekday: 4, training_module_id: session.id },
      ],
    })
  );
  await done(api.admin.del(`/events/${events[1]}`));
  await done(api.admin.del(`/events/${events[2]}`));
  assert.equal(
    await refusal(),
    "Used by 1 upcoming event and 1 programme. Archive it instead."
  );

  await done(api.admin.del(`/events/${events[0]}`));
  await done(
    api.admin.patch(`/training-modules/${session.id}`, { archived: true })
  );
  assert.equal(await refusal(), "Used by 1 programme.");

  await done(api.admin.del(`/training-programs/${program.id}`));
  assert.equal((await remove()).status, 204);
  assert.equal((await remove()).status, 404);
});

test("sessions and programmes can't lose their title", async () => {
  const session = await createSession(PUNCH);
  const { program } = await done(
    api.admin.post("/training-programs", { title: "Basics", duration_weeks: 1 })
  );
  for (const path of [
    `/training-modules/${session.id}`,
    `/training-programs/${program.id}`,
  ]) {
    for (const title of ["", "  ", null]) {
      const { status, body } = await api.admin.patch(path, { title });
      assert.equal(status, 400);
      assert.equal(body.error.message, "Title is required");
    }
    await done(api.admin.patch(path, { title: "Kihon 2" }));
  }
});
