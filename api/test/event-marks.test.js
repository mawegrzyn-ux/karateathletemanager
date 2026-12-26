const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// An athlete has one mark per event. The athlete, a guardian and the coach
// all set and see that same one, also when the event has exercises.

let api, clubId, mia, coach;
before(async () => {
  api = await startApi();
  clubId = (await done(api.admin.post("/admin/clubs", { name: "Test club" })))
    .club.id;
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: "Mia", last_name: "Test" })
  );
  const { coach: hana } = await done(
    api.admin.post("/admin/coaches", { first_name: "Hana", last_name: "Test" })
  );
  await done(
    api.admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [athlete.id] })
  );
  await done(
    api.admin.put(`/admin/clubs/${clubId}/coaches`, { coachIds: [hana.id] })
  );
  mia = await register(`/athletes/${athlete.id}`, "mia@example.com");
  mia.athleteId = athlete.id;
  coach = await register(`/admin/coaches/${hana.id}`, "hana@example.com");
});
after(() => api?.stop());

async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

async function register(profile, email) {
  const { invite } = await done(
    api.admin.post(`${profile}/invite-link`, { email })
  );
  const session = api.session();
  await done(
    session.post("/auth/register", {
      invite_token: invite.token,
      password: PASSWORD,
    })
  );
  return session;
}

// A class for Mia with two exercises.
async function createClass() {
  const date = "2030-01-07";
  const { event } = await done(
    api.admin.post("/events", {
      title: "Class",
      event_type: "training",
      start_date: date,
      end_date: date,
      athlete_ids: [mia.athleteId],
    })
  );
  const items = [];
  for (const title of ["Oi-zuki", "Mae-geri"]) {
    const { item } = await done(
      api.admin.post(`/events/${event.id}/items`, {
        item_type: "training",
        title,
        item_date: date,
        start_time: "18:00",
        end_time: "18:30",
      })
    );
    items.push(item.id);
  }
  return { id: event.id, items };
}

const mark = (session, { id }, status) =>
  done(session.patch(`/events/${id}/athletes/${mia.athleteId}`, { status }));
const tick = (session, { id, items }, n, status) =>
  done(
    session.patch(`/events/${id}/items/${items[n]}/athletes/${mia.athleteId}`, {
      status,
    })
  );

// The mark on Mia's schedule. Her coach has to see the same one.
async function markOf({ id }) {
  const { events } = await done(mia.get("/events"));
  const { my_status } = events.find((event) => event.id === id);
  const { event } = await done(coach.get(`/events/${id}`));
  assert.equal(event.athlete_status[0].status, my_status);
  return my_status;
}

test("a coach's mark shows on the athlete's schedule", async () => {
  const event = await createClass();
  assert.equal(await markOf(event), "pending");
  for (const status of ["completed", "failed", "pending"]) {
    await mark(coach, event, status);
    assert.equal(await markOf(event), status);
  }
});

test("a swipe by the athlete shows for the coach", async () => {
  const event = await createClass();
  for (const status of ["completed", "failed"]) {
    await done(mia.patch(`/events/${event.id}/status`, { status }));
    assert.equal(await markOf(event), status);
  }
});

test("marking the last exercise marks the class", async () => {
  const event = await createClass();
  assert.equal((await tick(mia, event, 0, "failed")).event_status, undefined);
  assert.equal(await markOf(event), "pending");
  assert.equal((await tick(mia, event, 1, "completed")).event_status, "completed");
  assert.equal(await markOf(event), "completed");

  const missed = await createClass();
  await tick(mia, missed, 0, "failed");
  await tick(mia, missed, 1, "failed");
  assert.equal(await markOf(missed), "failed");
});

test("exercises don't change a mark that somebody set", async () => {
  const event = await createClass();
  await mark(coach, event, "failed");
  await tick(mia, event, 0, "completed");
  assert.equal((await tick(mia, event, 1, "completed")).event_status, undefined);
  assert.equal(await markOf(event), "failed");

  await mark(coach, event, "completed");
  await tick(mia, event, 1, "pending");
  assert.equal(await markOf(event), "completed");
});

test("marks from before are kept", async () => {
  const [finished, missedOne, halfway, coachSaidDone] = [
    await createClass(),
    await createClass(),
    await createClass(),
    await createClass(),
  ];
  await tick(mia, finished, 0, "completed");
  await tick(mia, finished, 1, "completed");
  await tick(mia, missedOne, 0, "completed");
  await tick(mia, missedOne, 1, "failed");
  await tick(mia, halfway, 0, "completed");
  await tick(mia, coachSaidDone, 0, "failed");
  // As it was: what the athlete saw was worked out from the exercises.
  await api.query("DELETE FROM nk_event_athlete_status");
  await mark(coach, coachSaidDone, "completed");

  await api.migrateAgain();
  assert.equal(await markOf(finished), "completed");
  assert.equal(await markOf(missedOne), "failed");
  assert.equal(await markOf(halfway), "pending");
  assert.equal(await markOf(coachSaidDone), "completed");
});
