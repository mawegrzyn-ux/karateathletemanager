const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// Everyone who can open an event is told where it is.

const HALL = {
  name: "Main hall",
  address: "12 Mill Lane",
  contact_name: "Sam",
  contact_phone: "0123",
  contact_email: "sam@example.com",
};
const CENTRE = { ...HALL, name: "Sports centre", address: "1 High Street" };

let api, mia, coach, hall, centre;
before(async () => {
  api = await startApi();
  const { club } = await done(
    api.admin.post("/admin/clubs", { name: "Test club" })
  );
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: "Mia", last_name: "Test" })
  );
  const { coach: hana } = await done(
    api.admin.post("/admin/coaches", { first_name: "Hana", last_name: "Test" })
  );
  await done(
    api.admin.put(`/admin/clubs/${club.id}/athletes`, { athleteIds: [athlete.id] })
  );
  await done(
    api.admin.put(`/admin/clubs/${club.id}/coaches`, { coachIds: [hana.id] })
  );
  mia = await register(`/athletes/${athlete.id}`, "mia@example.com");
  mia.athleteId = athlete.id;
  coach = await register(`/admin/coaches/${hana.id}`, "hana@example.com");

  const own = `/admin/clubs/${club.id}/venues`;
  hall = (await done(api.admin.post(own, HALL))).venue.id;
  centre = (await done(api.admin.post("/admin/venues", CENTRE))).venue.id;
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

async function createEvent(venue_id) {
  const { event } = await done(
    api.admin.post("/events", {
      title: "Class",
      event_type: "training",
      start_date: "2030-01-07",
      end_date: "2030-01-07",
      athlete_ids: [mia.athleteId],
      venue_id,
    })
  );
  return event.id;
}

const venueSeenBy = async (session, event) =>
  (await done(session.get(`/events/${event}`))).event.venue;

test("an athlete sees the club's own venue, without the contact", async () => {
  const { name, address } = HALL;
  const event = await createEvent(hall);
  assert.deepEqual(await venueSeenBy(mia, event), { name, address });
});

test("a coach and an admin see the contact too", async () => {
  const event = await createEvent(hall);
  assert.deepEqual(await venueSeenBy(coach, event), HALL);
  assert.deepEqual(await venueSeenBy(api.admin, event), HALL);
});

test("everyone sees the contact at a shared venue", async () => {
  assert.deepEqual(await venueSeenBy(mia, await createEvent(centre)), CENTRE);
});

test("a changed venue comes back with the change", async () => {
  const id = await createEvent(hall);
  const change = async (venue_id) =>
    (await done(coach.patch(`/events/${id}`, { venue_id }))).event.venue;
  assert.deepEqual(await change(centre), CENTRE);
  assert.equal(await change(null), null);
});
