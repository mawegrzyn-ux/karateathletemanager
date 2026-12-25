const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi } = require("./helpers/api");

// What a scheduled session says about its exercises: how much to do, and
// the coach's own words.

let api;
let clubId;

before(async () => {
  api = await startApi();
  clubId = (await done(api.admin.post("/admin/clubs", { name: "Test club" })))
    .club.id;
});
after(() => api?.stop());

// Setting up isn't what's being tested, so it either works or stops here.
async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

async function createAthlete(name) {
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: name, last_name: "Test" })
  );
  return athlete.id;
}

// An event made from a session with these exercises.
async function schedule(items, athleteIds) {
  const { module } = await done(
    api.admin.post("/training-modules", { title: "Kihon", items })
  );
  const { event } = await done(
    api.admin.post("/events", {
      title: "Kihon",
      event_type: "training",
      club_id: clubId,
      start_date: "2027-01-05",
      end_date: "2027-01-05",
      training_module_id: module.id,
      athlete_ids: athleteIds,
    })
  );
  return event.id;
}

const itemsOf = async (eventId) =>
  (await done(api.admin.get(`/events/${eventId}`))).items;

test("a scheduled exercise says how much to do", async () => {
  const eventId = await schedule(
    [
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
      { item_type: "exercise", name: "Cool down" },
      { item_type: "rest" },
    ],
    [await createAthlete("Mia")]
  );
  assert.deepEqual(
    (await itemsOf(eventId)).map((item) => item.title),
    [
      "Warm-up jog — 5 min",
      "Oi-zuki — 3 × 10",
      "Rest 1 min",
      "Stance hold — 3 × 30 s",
      "Sprints — 6 × 60 m",
      "Bag work — 1 min 30 s",
      "Kumite walk — 800 m",
      "Long run — 1 h 30 min",
      "Push-ups — 1 rep",
      "Kata — 2 sets",
      "Cool down",
      "Rest",
    ]
  );
});

test("a deploy leaves an athlete's own notes alone", async () => {
  const mia = await createAthlete("Mia");
  const eventId = await schedule(
    [
      { item_type: "exercise", name: "Oi-zuki", explanation: "<p>Low <b>stance</b></p>" },
      { item_type: "exercise", name: "Gyaku-zuki", explanation: "<p>From the hip</p>" },
      { item_type: "exercise", name: "Mae-geri", explanation: "<p>Knee first</p>" },
    ],
    [mia]
  );
  const [, second, third] = await itemsOf(eventId);
  const note = async (item, notes) => {
    const { status } = await done(
      api.admin.patch(`/events/${eventId}/items/${item.id}/athletes/${mia}`, {
        status: "completed",
        notes,
      })
    );
    assert.equal(status.notes, notes);
  };
  await note(second, "Felt good");
  // An earlier deploy copied the coach's words here, who then changed them.
  await note(third, third.notes);
  await done(
    api.admin.patch(`/events/${eventId}/items/${third.id}`, {
      notes: "<p>Knee first, hands up</p>",
    })
  );

  await api.migrateAgain();
  const notes = (await itemsOf(eventId)).map(
    (item) => item.athlete_status[0].notes
  );
  assert.deepEqual(notes, [null, "Felt good", null]);
});

test("a picked exercise brings its own text, unless the coach has typed one", async () => {
  const eventId = await schedule(
    [
      { item_type: "exercise", name: "Oi-zuki", explanation: "<p>Low stance</p>" },
      { item_type: "exercise", name: "Mae-geri", explanation: "<p>Knee first</p>" },
      { item_type: "exercise", name: "Kiba-dachi" },
    ],
    [await createAthlete("Mia")]
  );
  const [oiZuki, maeGeri, kibaDachi] = await itemsOf(eventId);
  const change = async (fields) =>
    (await done(api.admin.patch(`/events/${eventId}/items/${oiZuki.id}`, fields)))
      .item.notes;
  const pick = (item) =>
    change({ training_module_item_id: item.training_module_item_id });

  assert.equal(await pick(maeGeri), "<p>Knee first</p>");
  assert.equal(await pick(kibaDachi), null);
  await change({ notes: "Left only today" });
  assert.equal(await pick(maeGeri), "Left only today");

  // Before, the former exercise's text stayed. The next deploy puts that
  // right, once.
  await api.query(
    `UPDATE nk_event_items SET time_is_placeholder = NULL, notes = $2
     WHERE id = $1`,
    [oiZuki.id, "<p>Low stance</p>"]
  );
  await api.migrateAgain();
  const noteOf = async (at) => (await itemsOf(eventId))[at].notes;
  assert.equal(await noteOf(0), "<p>Knee first</p>");
  await change({ notes: "<p>Low stance</p>" });
  await api.migrateAgain();
  assert.equal(await noteOf(0), "<p>Low stance</p>");
});

test("made-up times are known from the ones a coach has set", async () => {
  const eventId = await schedule(
    [
      { item_type: "exercise", name: "Warm-up jog", duration_seconds: 300 },
      { item_type: "exercise", name: "Bag work", duration_seconds: 900 },
      { item_type: "exercise", name: "Sparring", duration_seconds: 900 },
      { item_type: "rest" },
    ],
    [await createAthlete("Mia")]
  );
  const [warmUp, bagWork, sparring] = await itemsOf(eventId);
  // As long as it was, but not where it was.
  for (const [field, time] of [
    ["start_time", "18:30"],
    ["end_time", "18:45"],
  ]) {
    await done(
      api.admin.patch(`/events/${eventId}/items/${sparring.id}`, { [field]: time })
    );
  }
  await done(
    api.admin.post(`/events/${eventId}/items`, {
      item_type: "training",
      title: "Bag work once more",
      item_date: "2027-01-05",
      start_time: "18:45",
      end_time: "19:00",
      training_module_item_id: bagWork.training_module_item_id,
    })
  );
  const madeUp = async () =>
    (await itemsOf(eventId))
      .filter((item) => item.time_is_placeholder)
      .map((item) => item.title);
  assert.deepEqual(await madeUp(), ["Warm-up jog — 5 min", "Bag work — 15 min", "Rest"]);

  // Events from before the server kept this, one with an exercise that has
  // since lost its link and has its dose as it was written then.
  await done(
    api.admin.patch(`/events/${eventId}/items/${warmUp.id}`, {
      title: "Warm-up jog — 300s",
      training_module_item_id: null,
    })
  );
  await done(
    api.admin.patch(`/events/${eventId}/items/${bagWork.id}`, { end_time: "09:30" })
  );
  await api.query("UPDATE nk_event_items SET time_is_placeholder = NULL");
  await api.migrateAgain();
  assert.deepEqual(await madeUp(), ["Warm-up jog — 300s", "Rest"]);
});
