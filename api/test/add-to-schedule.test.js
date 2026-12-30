const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// What the form for a new event starts with: the types a club wants first,
// and what this person added before.

let api, clubId, mia, ben, coach;
before(async () => {
  api = await startApi();
  const { club } = await done(api.admin.post("/admin/clubs", { name: "Test club" }));
  clubId = club.id;
  [mia, ben] = await Promise.all(["Mia", "Ben"].map(createAthlete));
  const { coach: hana } = await done(
    api.admin.post("/admin/coaches", { first_name: "Hana", last_name: "Test" })
  );
  await done(api.admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [mia, ben] }));
  await done(api.admin.put(`/admin/clubs/${clubId}/coaches`, { coachIds: [hana.id] }));
  coach = await register(`/admin/coaches/${hana.id}`, "hana@example.com");
});
after(() => api?.stop());

test("the clubs a coach is in are marked as theirs", async () => {
  await done(api.admin.post("/admin/clubs", { name: "Another club" }));
  const { clubs } = await done(coach.get("/admin/clubs"));
  assert.deepEqual(
    clubs.map((c) => [c.name, c.is_mine]),
    [
      ["Another club", false],
      ["Test club", true],
    ]
  );
});

async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

async function createAthlete(first_name) {
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name, last_name: "Test" })
  );
  return athlete.id;
}

async function register(profile, email) {
  const { invite } = await done(api.admin.post(`${profile}/invite-link`, { email }));
  const session = api.session();
  await done(
    session.post("/auth/register", { invite_token: invite.token, password: PASSWORD })
  );
  return session;
}

const add = (session, title, fields) =>
  done(
    session.post("/events", {
      title,
      event_type: "training",
      start_date: "2030-01-08",
      end_date: "2030-01-08",
      ...fields,
    })
  );

const recent = async (session) => (await done(session.get("/events/recent"))).events;

const types = async () =>
  (await done(api.admin.get(`/event-types?club_id=${clubId}`))).types;
const shownFirst = async () =>
  (await types()).filter((t) => t.show_first).map((t) => t.key).sort();
const typeId = async (key) => (await types()).find((t) => t.key === key).id;

test("a new club starts with three types first, and can have four", async () => {
  assert.deepEqual(await shownFirst(), ["competition", "grading", "training"]);
  const show = async (key, show_first) =>
    api.admin.patch(`/event-types/${await typeId(key)}`, { show_first });

  assert.equal((await show("seminar", true)).status, 200);
  const fifth = await show("travel", true);
  assert.equal(fifth.status, 400);
  assert.match(fifth.body.error.message, /Only 4 types/);
  // Saving one that is already there isn't a fifth.
  assert.equal((await show("seminar", true)).status, 200);
  assert.equal((await show("grading", false)).status, 200);
  assert.equal((await show("travel", true)).status, 200);
  assert.deepEqual(await shownFirst(), ["competition", "seminar", "training", "travel"]);
  assert.equal((await show("travel", "yes")).status, 400);
});

test("a series comes back as one, with its rule, last day and athletes", async () => {
  assert.deepEqual(await recent(coach), []);
  await add(coach, "Juniors", {
    start_time: "18:00",
    end_time: "19:30",
    athlete_ids: [mia, ben],
    repeat: { freq: "weekly", interval: 1, weekdays: [2], end: { type: "count", count: 3 } },
  });
  await add(coach, "Cup", { event_type: "competition", athlete_ids: [mia] });

  const [cup, juniors, ...rest] = await recent(coach);
  assert.equal(rest.length, 0);
  assert.equal(cup.title, "Cup");
  assert.equal(cup.repeat_rule, null);
  assert.equal(juniors.start_date, "2030-01-08");
  assert.equal(juniors.last_date, "2030-01-22");
  assert.deepEqual(juniors.repeat_rule, { freq: "weekly", interval: 1, weekdays: [2] });
  assert.deepEqual(juniors.athlete_ids.sort(), [mia, ben].sort());
});

test("every 2 weeks on Saturday and Sunday is every other weekend", async () => {
  const { events } = await add(coach, "Weekend course", {
    start_date: "2030-01-12",
    end_date: "2030-01-12",
    athlete_ids: [mia],
    repeat: { freq: "weekly", interval: 2, weekdays: [6, 0], end: { type: "count", count: 4 } },
  });
  assert.deepEqual(
    events.map((e) => e.start_date),
    ["2030-01-12", "2030-01-13", "2030-01-26", "2030-01-27"]
  );
});

test("what somebody else added isn't offered", async () => {
  await add(api.admin, "Admin's own", { athlete_ids: [mia] });
  assert.ok((await recent(api.admin)).some((e) => e.title === "Admin's own"));
  assert.ok(!(await recent(coach)).some((e) => e.title === "Admin's own"));

  const athlete = await register(`/athletes/${mia}`, "mia@example.com");
  assert.deepEqual(await recent(athlete), []);
  await add(athlete, "Run");
  assert.deepEqual((await recent(athlete)).map((e) => e.title), ["Run"]);
});
