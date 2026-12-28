const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// A programme that a coach starts for a group is one class for all of them. An
// athlete who moves or removes theirs changes nothing for the others.

const MONDAY = "2099-03-02";
const TIME = { start_time: "18:00", end_time: "19:30" };

let api, clubId, coach, mia, ben, kicks, kumite, programme;
before(async () => {
  api = await startApi();
  clubId = (await done(api.admin.post("/admin/clubs", { name: "Test club" }))).club.id;
  mia = await createAthlete("Mia");
  ben = await createAthlete("Ben");
  await done(
    api.admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [mia.id, ben.id] })
  );
  const { coach: hana } = await done(
    api.admin.post("/admin/coaches", { first_name: "Hana", last_name: "Test" })
  );
  await done(api.admin.put(`/admin/clubs/${clubId}/coaches`, { coachIds: [hana.id] }));
  coach = await register(`/admin/coaches/${hana.id}`, "hana@example.com");
  for (const athlete of [mia, ben]) {
    athlete.session = await register(
      `/athletes/${athlete.id}`,
      `${athlete.name}@example.com`
    );
  }
  [kicks, kumite] = [await createSession("Kicks"), await createSession("Kumite")];
  programme = await createProgramme("Kick block", 2, { 4: [kumite], 1: [kicks] });
});
after(() => api?.stop());

async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

async function createAthlete(first_name) {
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name, last_name: "Test" })
  );
  return { id: athlete.id, name: first_name.toLowerCase() };
}

async function register(profile, email) {
  const { invite } = await done(api.admin.post(`${profile}/invite-link`, { email }));
  const session = api.session();
  await done(
    session.post("/auth/register", { invite_token: invite.token, password: PASSWORD })
  );
  return session;
}

async function createSession(title) {
  const items = ["Warm-up", "Pads"].map((name) => ({ item_type: "exercise", name }));
  const { module } = await done(api.admin.post("/training-modules", { title, items }));
  return module.id;
}

async function createProgramme(title, duration_weeks, days) {
  const { program } = await done(
    coach.post("/training-programs", { title, duration_weeks })
  );
  for (const [weekday, training_module_ids] of Object.entries(days)) {
    await done(
      coach.put(`/training-programs/${program.id}/days/${weekday}`, { training_module_ids })
    );
  }
  return program.id;
}

const start = (session, fields) =>
  done(
    session.post(`/training-programs/${programme}/enroll`, {
      start_date: MONDAY,
      ...fields,
    })
  );
const startForBoth = () => start(coach, { athlete_ids: [mia.id, ben.id], ...TIME });

const schedule = async (session) =>
  (await done(session.get("/events?from=2099-01-01&to=2099-12-31"))).events;
const days = async (session) =>
  (await schedule(session)).map((e) => [e.title, e.start_date]).sort(byDate);
const byDate = (a, b) => a[1].localeCompare(b[1]);
const enrollmentOf = async ({ id, session }) =>
  (await done(session.get(`/training-programs/enrollments/${id}`))).enrollments[0];
const cleanUp = () =>
  api.query("DELETE FROM nk_events").then(() =>
    api.query("DELETE FROM nk_training_program_enrollments")
  );

const ALL = [
  ["Kicks", "2099-03-02"],
  ["Kumite", "2099-03-05"],
  ["Kicks", "2099-03-09"],
  ["Kumite", "2099-03-12"],
];

test("started for a group, each session is on the coach's schedule once", async () => {
  const { athlete_count, event_count, events } = await startForBoth();
  assert.deepEqual([athlete_count, event_count], [2, 4]);
  const listed = await schedule(coach);
  assert.deepEqual(await days(coach), ALL);
  for (const event of [...events, ...listed]) {
    assert.deepEqual(event.athlete_ids, [mia.id, ben.id].sort((a, b) => a - b));
    assert.deepEqual([event.start_time, event.end_time], ["18:00:00", "19:30:00"]);
  }
  assert.deepEqual(await days(mia.session), ALL);
  // How many others there are is for whoever runs the class.
  assert.equal((await schedule(mia.session))[0].athlete_ids, undefined);

  // One register, and the exercises once for all.
  const { athletes, items, in_series, in_programme } = await done(
    coach.get(`/events/${events[0].id}`)
  );
  assert.deepEqual(athletes.map((a) => a.first_name), ["Ben", "Mia"]);
  assert.equal(items.length, 2);
  assert.deepEqual([in_series, in_programme], [true, true]);
  await cleanUp();
});

test("the sessions count in the order they come, whatever day it starts", async () => {
  // A Wednesday: the Thursday comes before the Monday.
  await start(mia.session, { start_date: "2099-03-04" });
  const { events, id } = await enrollmentOf(mia);
  assert.deepEqual(
    events.map((e) => e.start_date),
    ["2099-03-05", "2099-03-09", "2099-03-12", "2099-03-16"]
  );
  // From the Monday on, one day later. The Thursday before it stays.
  await done(
    mia.session.patch(`/training-programs/enrollments/${id}/shift`, {
      from_event_id: events[1].id,
      new_start_date: "2099-03-10",
    })
  );
  assert.deepEqual(
    (await days(mia.session)).map(([, date]) => date),
    ["2099-03-05", "2099-03-10", "2099-03-13", "2099-03-17"]
  );
  await cleanUp();
});

test("an athlete moves the rest of theirs, and the group's stays", async () => {
  await startForBoth();
  const { id, events } = await enrollmentOf(mia);
  await done(mia.session.patch(`/events/${events[1].id}/status`, { status: "completed" }));
  await done(
    mia.session.patch(`/training-programs/enrollments/${id}/shift`, {
      from_event_id: events[1].id,
      new_start_date: "2099-03-06",
    })
  );
  assert.deepEqual(await days(mia.session), [
    ALL[0],
    ["Kumite", "2099-03-06"],
    ["Kicks", "2099-03-10"],
    ["Kumite", "2099-03-13"],
  ]);
  assert.deepEqual(await days(ben.session), ALL);
  assert.equal((await days(coach)).length, 7);

  // With time, exercises and mark, and still in the programme.
  const moved = (await schedule(mia.session)).find((e) => e.start_date === "2099-03-06");
  assert.deepEqual([moved.start_time, moved.my_status], ["18:00:00", "completed"]);
  const { items } = await done(mia.session.get(`/events/${moved.id}`));
  assert.deepEqual(
    items.map((i) => [i.title, i.item_date, i.athlete_status[0].status]),
    ["Warm-up", "Pads"].map((title) => [title, "2099-03-06", "completed"])
  );
  assert.equal((await enrollmentOf(mia)).events.length, 4);

  // Off her schedule, all of it. Ben has the class to himself.
  await done(mia.session.del(`/training-programs/enrollments/${id}`));
  assert.deepEqual(await days(mia.session), []);
  assert.deepEqual(await days(coach), ALL);
  assert.ok((await schedule(coach)).every((e) => e.athlete_ids.length === 1));
  await done(
    ben.session.del(`/training-programs/enrollments/${(await enrollmentOf(ben)).id}`)
  );
  assert.deepEqual(await api.query("SELECT id FROM nk_events"), []);
});

test("two who leave at the same moment leave nothing behind", async () => {
  for (let i = 0; i < 5; i++) {
    await startForBoth();
    await Promise.all(
      [mia, ben].map(async (athlete) => {
        const { id } = await enrollmentOf(athlete);
        await done(athlete.session.del(`/training-programs/enrollments/${id}`));
      })
    );
    assert.deepEqual(await api.query("SELECT id FROM nk_events"), []);
  }
});

test("only a coach changes a group's session", async () => {
  const { events } = await startForBoth();
  const path = `/events/${events[0].id}`;
  assert.equal((await done(mia.session.get(path))).can_change, false);
  const refused = [
    mia.session.patch(path, { start_date: "2099-03-03", end_date: "2099-03-03" }),
    mia.session.del(path),
    mia.session.patch(`${path}/series`, { start_time: "10:00" }),
    mia.session.del(`${path}/series`),
    mia.session.put(`${path}/athletes`, { athlete_ids: [mia.id] }),
    mia.session.post(`${path}/items`, { item_type: "training", title: "More" }),
  ];
  for (const { status, body } of await Promise.all(refused)) {
    assert.equal(status, 403);
    assert.match(body.error.message, /^This session is for a group/);
  }
  assert.deepEqual(await days(ben.session), ALL);

  assert.equal((await done(coach.get(path))).can_change, true);
  await done(coach.patch(`${path}/series`, { start_time: "17:00", end_time: "18:00" }));
  assert.ok((await schedule(ben.session)).every((e) => e.start_time === "17:00:00"));
  // The sessions differ in their titles, so there's no title for them all.
  assert.equal((await coach.patch(`${path}/series`, { title: "Kicks" })).status, 400);

  await done(coach.del(`${path}/series`));
  assert.deepEqual(await days(mia.session), []);
  assert.equal(await enrollmentOf(mia), undefined);
  await cleanUp();
});

test("an athlete's own programme is theirs to change", async () => {
  await start(mia.session);
  const [first] = await schedule(mia.session);
  assert.equal((await done(mia.session.get(`/events/${first.id}`))).can_change, true);
  await done(mia.session.del(`/events/${first.id}`));
  assert.equal((await days(mia.session)).length, 3);
  assert.deepEqual(await days(ben.session), []);
  await cleanUp();
});

test("each weekday is saved on its own", async () => {
  const id = await createProgramme("Two hands", 1, {});
  const path = `/training-programs/${id}`;
  await Promise.all([
    done(coach.put(`${path}/days/1`, { training_module_ids: [kicks, kumite] })),
    done(coach.put(`${path}/days/3`, { training_module_ids: [kumite] })),
  ]);
  const sessions = async () =>
    (await done(coach.get(path))).program.sessions.map((s) => [s.weekday, s.module_title]);
  assert.deepEqual(await sessions(), [
    [1, "Kicks"],
    [1, "Kumite"],
    [3, "Kumite"],
  ]);
  const gone = await coach.put(`${path}/days/3`, { training_module_ids: [999999] });
  assert.equal(gone.body.error.message, "That training session isn't there any more");
  await done(coach.put(`${path}/days/1`, { training_module_ids: [] }));
  assert.deepEqual(await sessions(), [[3, "Kumite"]]);
  assert.equal((await mia.session.put(`${path}/days/1`, {})).status, 403);
});

test("times that make no sense are refused", async () => {
  const path = `/training-programs/${programme}/enroll`;
  for (const times of [
    { start_time: "18" },
    { start_time: "18:00", end_time: "17:00" },
    { end_time: "17:00" },
  ]) {
    const { status } = await mia.session.post(path, { start_date: MONDAY, ...times });
    assert.equal(status, 400);
  }
  assert.deepEqual(await days(mia.session), []);
});

test("programmes from before, with events for each athlete, still work", async () => {
  const { events } = await start(coach, { athlete_ids: [mia.id] });
  await api.query("UPDATE nk_events SET recurrence_id = NULL");
  await api.query("UPDATE nk_training_program_enrollments SET recurrence_id = NULL");
  const { id, events: own } = await enrollmentOf(mia);
  assert.equal(own.length, 4);
  // Somebody has joined her for one of them, and keeps it.
  await done(
    coach.put(`/events/${events[0].id}/athletes`, { athlete_ids: [mia.id, ben.id] })
  );
  await done(mia.session.del(`/training-programs/enrollments/${id}`));
  assert.deepEqual(await days(mia.session), []);
  assert.deepEqual(await days(ben.session), [ALL[0]]);
  await cleanUp();
});
