const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

let api;
let clubId;

before(async () => {
  api = await startApi();
  const { body } = await api.admin.post("/admin/clubs", { name: "Test club" });
  clubId = body.club.id;
});
after(() => api?.stop());

const PROFILES = {
  athlete: { path: "/athletes", key: "athlete", members: "athletes" },
  coach: { path: "/admin/coaches", key: "coach", members: "coaches" },
  referee: { path: "/admin/referees", key: "referee", members: null },
};

async function createPerson(type, name) {
  const { path, key } = PROFILES[type];
  const { body } = await api.admin.post(path, {
    first_name: name,
    last_name: "Test",
  });
  return body[key];
}

async function invite(type, person, email) {
  const { body } = await api.admin.post(
    `${PROFILES[type].path}/${person.id}/invite-link`,
    { email, club_id: PROFILES[type].members ? clubId : undefined }
  );
  return body.invite.token;
}

for (const [type, { members }] of Object.entries(PROFILES)) {
  test(`an invited ${type} gets a working account that is already theirs`, async () => {
    const person = await createPerson(type, "Hana");
    const token = await invite(type, person, `${type}@example.com`);

    const visitor = api.session();
    const registered = await visitor.post("/auth/register", {
      invite_token: token,
      password: PASSWORD,
    });
    assert.equal(registered.status, 201, api.output());
    assert.equal(registered.body.user.status, "active");
    assert.equal(registered.body.user.role, type);
    assert.equal(registered.body.user[`${type}_id`], person.id);

    // Signed in already, and the first page the app opens answers.
    assert.equal((await visitor.get("/events")).status, 200);

    // The profile is one the account can switch back to later.
    const switched = await visitor.post("/auth/switch-role", {
      role: type,
      profile_id: person.id,
    });
    assert.equal(switched.status, 200);

    if (members) {
      const { body } = await api.admin.get(`/admin/clubs/${clubId}/${members}`);
      const ids = body.athleteIds ?? body.coaches.map((c) => c.id);
      assert.ok(ids.includes(person.id), "joined the club in the invite");
    }

    const secondTry = await api.session().post("/auth/register", {
      invite_token: token,
      password: PASSWORD,
    });
    assert.equal(secondTry.status, 400, "an invite works once");
  });

  test(`an unused invite goes when its ${type} is deleted`, async () => {
    const person = await createPerson(type, "Short");
    const other = await createPerson(type, "Stays");
    const token = await invite(type, person, `gone.${type}@example.com`);
    const otherToken = await invite(type, other, `stays.${type}@example.com`);

    const deleted = await api.admin.del(`${PROFILES[type].path}/${person.id}`);
    assert.equal(deleted.status, 204);

    const left = await api.query(
      "SELECT token FROM nk_profile_invites WHERE token = ANY($1)",
      [[token, otherToken]]
    );
    assert.deepEqual(left, [{ token: otherToken }]);

    const again = await api.admin.del(`${PROFILES[type].path}/${person.id}`);
    assert.equal(again.status, 404);
  });
}

test("an invite for someone who no longer exists says so", async () => {
  // Left behind by a deletion before invites were cleaned up with it.
  await api.query(
    `INSERT INTO nk_profile_invites (profile_type, profile_id, email, token, expires_at)
     VALUES ('coach', 999999, 'nobody@example.com', 'orphan', NOW() + INTERVAL '1 day')`
  );
  const { status, body } = await api.session().post("/auth/register", {
    invite_token: "orphan",
    password: PASSWORD,
  });
  assert.equal(status, 400, api.output());
  assert.equal(body.error.message, "Invalid or expired invite link");
});

test("a club admin can invite their athletes, but not a coach", async () => {
  const hana = await createPerson("coach", "Hana");
  const marcus = await createPerson("coach", "Marcus");
  const mia = await createPerson("athlete", "Mia");
  const members = `/admin/clubs/${clubId}`;
  await api.admin.put(`${members}/athletes`, { athleteIds: [mia.id] });
  await api.admin.put(`${members}/coaches`, { coachIds: [hana.id, marcus.id] });
  await api.admin.patch(`${members}/coaches/${hana.id}`, { is_admin: true });

  const clubAdmin = api.session();
  await clubAdmin.post("/auth/register", {
    invite_token: await invite("coach", hana, "runs-a-club@example.com"),
    password: PASSWORD,
  });

  const body = { email: "someone@example.com", club_id: clubId };
  const forMia = await clubAdmin.post(`/athletes/${mia.id}/invite-link`, body);
  assert.equal(forMia.status, 200);

  // It would sign them in as Marcus, in every club he belongs to.
  for (const clubToJoin of [clubId, undefined]) {
    const forMarcus = await clubAdmin.post(
      `/admin/coaches/${marcus.id}/invite-link`,
      { ...body, club_id: clubToJoin }
    );
    assert.equal(forMarcus.status, 403);
  }
});
