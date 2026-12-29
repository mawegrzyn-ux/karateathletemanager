const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi } = require("./helpers/api");

// "Squad session" is "Training" and "Rest" is "Time off", also for what was on
// the schedule already.

let api, club, own, mia;
before(async () => {
  api = await startApi();
  club = (await done(api.admin.post("/admin/clubs", { name: "Test club" }))).club.id;
  own = (await done(api.admin.post("/admin/clubs", { name: "Own names" }))).club.id;
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: "Mia", last_name: "Test" })
  );
  mia = athlete.id;
});
after(() => api?.stop());

async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

const typesOf = async (clubId) =>
  (await done(api.admin.get(`/event-types?club_id=${clubId}`))).types;
const keysOf = async (clubId) => (await typesOf(clubId)).map((t) => t.key).sort();
const typeOf = async (id) =>
  (await done(api.admin.get(`/events/${id}`))).event.event_type;

const STANDARD = [
  "competition",
  "grading",
  "kata_performance",
  "other",
  "seminar",
  "time_off",
  "training",
  "training_camp",
  "travel",
];

// As a club had them before.
const oldType = (clubId, key, label, show_first = false) =>
  api.query(
    `INSERT INTO nk_event_types (club_id, key, label, is_standard, show_first)
     VALUES ($1, $2, $3, TRUE, $4)`,
    [clubId, key, label, show_first]
  );
async function oldEvent(clubId, type) {
  const [{ id }] = await api.query(
    `INSERT INTO nk_events (club_id, title, event_type, start_date, end_date, start_time)
     VALUES ($1, 'Thursday', $2, '2099-03-05', '2099-03-05', '18:00') RETURNING id`,
    [clubId, type]
  );
  await api.query("INSERT INTO nk_event_athletes (event_id, athlete_id) VALUES ($1, $2)", [
    id,
    mia,
  ]);
  return id;
}
const oldItem = async (eventId, type) =>
  (
    await api.query(
      `INSERT INTO nk_event_items (event_id, title, item_type, item_date, start_time, end_time)
       VALUES ($1, 'Part', $2, '2099-03-05', '18:00', '18:10') RETURNING id`,
      [eventId, type]
    )
  )[0].id;

test("a new club starts without the two", async () => {
  assert.deepEqual(await keysOf(club), STANDARD);
});

test("what was on the schedule keeps everything but the name of its type", async () => {
  await oldType(club, "squad_session", "Squad Session ");
  await oldType(club, "rest", "Rest", true);
  await oldType(own, "squad_session", "Sparring");
  await oldType(own, "rest", "Rest");
  const [squad, rest, training, noClub, sparring] = [
    await oldEvent(club, "squad_session"),
    await oldEvent(club, "rest"),
    await oldEvent(club, "training"),
    await oldEvent(null, "squad_session"),
    await oldEvent(own, "squad_session"),
  ];
  const [part, pause, sparringPart] = [
    await oldItem(training, "squad_session"),
    await oldItem(training, "rest"),
    await oldItem(sparring, "squad_session"),
  ];
  await done(
    api.admin.patch(`/events/${squad}/athletes/${mia}`, { status: "completed" })
  );

  await api.migrateAgain();
  assert.equal(await typeOf(squad), "training");
  assert.equal(await typeOf(rest), "time_off");
  assert.equal(await typeOf(training), "training");
  assert.equal(await typeOf(noClub), "training");
  const { event } = await done(api.admin.get(`/events/${squad}`));
  assert.deepEqual([event.title, event.start_time], ["Thursday", "18:00:00"]);
  assert.equal(event.athlete_status[0].status, "completed");

  // The rest between two exercises isn't a day off.
  const itemType = async (id) =>
    (await api.query("SELECT item_type FROM nk_event_items WHERE id = $1", [id]))[0]
      .item_type;
  assert.equal(await itemType(part), "training");
  assert.equal(await itemType(pause), "rest");

  assert.deepEqual(await keysOf(club), STANDARD);
  const timeOff = (await typesOf(club)).find((t) => t.key === "time_off");
  assert.equal(timeOff.show_first, true);

  // Somebody who called it "Sparring" means something else than training.
  assert.equal(await typeOf(sparring), "squad_session");
  assert.equal(await itemType(sparringPart), "squad_session");
  assert.deepEqual(await keysOf(own), [...STANDARD, "squad_session"].sort());
  const kept = (await typesOf(own)).find((t) => t.key === "squad_session");
  assert.deepEqual([kept.label, kept.is_standard], ["Sparring", false]);

  // Which ones they were is known, in case it has to be undone.
  const before = await api.query(
    "SELECT id, folded_from FROM nk_events WHERE folded_from IS NOT NULL ORDER BY id"
  );
  assert.deepEqual(before, [
    { id: squad, folded_from: "squad_session" },
    { id: rest, folded_from: "rest" },
    { id: noClub, folded_from: "squad_session" },
  ]);
});

test("a rest still goes between two exercises, and not on the schedule", async () => {
  const day = { start_date: "2099-03-05", end_date: "2099-03-05" };
  const event = { title: "Class", ...day, club_id: club, athlete_ids: [mia] };
  const rested = await api.admin.post("/events", { ...event, event_type: "rest" });
  assert.equal(rested.status, 400);
  const { event: made } = await done(
    api.admin.post("/events", { ...event, event_type: "training" })
  );
  const { item } = await done(
    api.admin.post(`/events/${made.id}/items`, {
      title: "Water",
      item_type: "rest",
      item_date: "2099-03-05",
      start_time: "18:30",
      end_time: "18:35",
    })
  );
  assert.equal(item.item_type, "rest");
  const path = `/events/${made.id}/items/${item.id}`;
  await done(api.admin.patch(path, { item_type: "training" }));
  await done(api.admin.patch(path, { item_type: "rest" }));
});
