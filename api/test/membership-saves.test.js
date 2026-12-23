const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// The Clubs and Users pages save a whole list at a time. Everyone who was on
// it already has to come out the way they went in.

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

async function createCoach(name) {
  const { coach } = await done(
    api.admin.post("/admin/coaches", { first_name: name, last_name: "Test" })
  );
  return coach.id;
}

async function createAthlete(name) {
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: name, last_name: "Test" })
  );
  return athlete.id;
}

// Active, and not linked to anybody.
async function createAccount(email) {
  const session = api.session();
  const { user } = await done(
    session.post("/auth/register", { email, password: PASSWORD })
  );
  await done(api.admin.patch(`/admin/users/${user.id}`, { status: "active" }));
  return { ...session, id: user.id };
}

const me = async (session) => (await session.get("/auth/me")).body.user;

test("a club keeps its club admin when its coaches change", async () => {
  const [hana, marcus] = [await createCoach("Hana"), await createCoach("Marcus")];
  const url = `/admin/clubs/${clubId}/coaches`;
  await done(api.admin.put(url, { coachIds: [hana] }));
  await done(api.admin.patch(`${url}/${hana}`, { is_admin: true }));

  await done(api.admin.put(url, { coachIds: [hana, marcus] }));
  assert.deepEqual((await done(api.admin.get(url))).coaches, [
    { id: hana, is_admin: true },
    { id: marcus, is_admin: false },
  ]);

  await done(api.admin.put(url, { coachIds: [hana] }));
  assert.deepEqual((await done(api.admin.get(url))).coaches, [
    { id: hana, is_admin: true },
  ]);

  // Someone who doesn't exist: refused, and nothing has changed.
  const refused = await api.admin.put(url, { coachIds: [marcus, 999999] });
  assert.equal(refused.status, 400);
  assert.deepEqual((await done(api.admin.get(url))).coaches, [
    { id: hana, is_admin: true },
  ]);
});

test("a guardian stays a guardian when their profiles change", async () => {
  const [mia, leo] = [await createAthlete("Mia"), await createAthlete("Leo")];
  const guardian = await createAccount("guardian@example.com");
  const { guardian_invite_token } = await done(
    api.admin.post(`/athletes/${mia}/guardian-invite-link`)
  );
  await done(
    guardian.post("/auth/link-guardian", { token: guardian_invite_token })
  );
  const guardiansOf = async (child) =>
    (await done(api.admin.get(`/athletes/${child}/guardians`))).guardians.map(
      (g) => g.id
    );

  const url = `/admin/users/${guardian.id}/athletes`;
  await done(api.admin.put(url, { athleteIds: [mia, leo] }));
  assert.deepEqual(await guardiansOf(mia), [guardian.id]);
  assert.deepEqual(await guardiansOf(leo), []);

  await done(api.admin.put(url, { athleteIds: [mia] }));
  assert.deepEqual(await guardiansOf(mia), [guardian.id]);
  assert.equal((await me(guardian)).athlete_id, mia);

  await done(api.admin.put(url, { athleteIds: [mia, leo] }));
  // Taken off here, they can't get back in with a link they still have. Not
  // for Leo either, where nothing says that they are a guardian.
  const forLeo = await done(
    api.admin.post(`/athletes/${leo}/guardian-invite-link`)
  );
  await done(api.admin.put(url, { athleteIds: [] }));
  for (const [child, token] of [
    [mia, guardian_invite_token],
    [leo, forLeo.guardian_invite_token],
  ]) {
    const pasted = await guardian.post("/auth/link-guardian", { token });
    assert.equal(pasted.status, 400);
    assert.equal((await guardian.get(`/athletes/${child}`)).status, 403);
  }
});

test("a squad ends up with exactly the athletes on the list", async () => {
  const ids = [];
  for (const name of ["Aiko", "Ben", "Cleo"]) ids.push(await createAthlete(name));
  const [aiko, ben, cleo] = ids;
  const url = `/admin/clubs/${clubId}/squads`;
  const { squad } = await done(api.admin.post(url, { name: "Kumite" }));
  const members = async () => {
    const { squads } = await done(api.admin.get(url));
    return squads.find((s) => s.id === squad.id).athlete_ids.sort((a, b) => a - b);
  };

  await done(
    api.admin.put(`${url}/${squad.id}/athletes`, { athleteIds: [aiko, ben] })
  );
  assert.deepEqual(await members(), [aiko, ben]);
  await done(
    api.admin.put(`${url}/${squad.id}/athletes`, { athleteIds: [ben, cleo, ben] })
  );
  assert.deepEqual(await members(), [ben, cleo]);
  await done(api.admin.put(`${url}/${squad.id}/athletes`, { athleteIds: [] }));
  assert.deepEqual(await members(), []);
});
