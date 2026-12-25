const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi, PASSWORD } = require("./helpers/api");

// What an account can see and do follows from the profiles it's linked to.

let api;
let clubId;
let coach;

before(async () => {
  api = await startApi();
  clubId = (await done(api.admin.post("/admin/clubs", { name: "Test club" })))
    .club.id;
  coach = await registerInvited(
    `/admin/coaches/${await createCoach("Hana")}`,
    "hana@example.com"
  );
});
after(() => api?.stop());

// Setting up isn't what's being tested, so it either works or stops here.
async function done(request) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

async function register(body) {
  const session = api.session();
  const { user } = await done(
    session.post("/auth/register", { ...body, password: PASSWORD })
  );
  return { ...session, id: user.id };
}

async function registerInvited(path, email) {
  const { invite } = await done(api.admin.post(`${path}/invite-link`, { email }));
  return register({ invite_token: invite.token });
}

async function createChild(name) {
  const { athlete } = await done(
    api.admin.post("/athletes", { first_name: name, last_name: "Test" })
  );
  return athlete.id;
}

async function createCoach(name) {
  const { coach } = await done(
    api.admin.post("/admin/coaches", { first_name: name, last_name: "Test" })
  );
  return coach.id;
}

// Signs up without an invitation, and so has to wait.
async function registerWaiting(email, wants = {}) {
  return register({ email, ...wants });
}

const approve = (session) =>
  done(api.admin.patch(`/admin/users/${session.id}`, { status: "active" }));

// Replaces who an account is linked to, as the Users page does.
const link = (session, kind, body) =>
  done(api.admin.put(`/admin/users/${session.id}/${kind}`, body));

async function guardianToken(child) {
  const { guardian_invite_token } = await done(
    api.admin.post(`/athletes/${child}/guardian-invite-link`)
  );
  return guardian_invite_token;
}

async function registerGuardian(email, child) {
  return register({ email, guardian_invite_token: await guardianToken(child) });
}

async function linkGuardian(session, child) {
  return done(
    session.post("/auth/link-guardian", { token: await guardianToken(child) })
  );
}

const statusOf = async (session, child) =>
  (await session.get(`/athletes/${child}`)).status;
const me = async (session) => (await session.get("/auth/me")).body.user;

test("a guardian who is removed can't reach the child any more", async () => {
  const mia = await createChild("Mia");
  const today = new Date().toISOString().slice(0, 10);
  await done(
    api.admin.post("/events", {
      title: "Mia's class",
      event_type: "training",
      start_date: today,
      end_date: today,
      athlete_ids: [mia],
    })
  );
  const stays = await registerGuardian("stays@example.com", mia);
  const goes = await registerGuardian("goes@example.com", mia);
  assert.equal(await statusOf(goes, mia), 200);

  const removed = await coach.del(`/athletes/${mia}/guardians/${goes.id}`);
  assert.equal(removed.status, 204);

  // In the session they already had open.
  assert.equal(await statusOf(goes, mia), 403);
  assert.deepEqual((await goes.get("/events")).body.events, []);
  const { role, athlete_id, athlete_name } = await me(goes);
  assert.deepEqual([role, athlete_id, athlete_name], [null, null, null]);

  // Nor does the next deploy, or logging in again, let them back in.
  await api.migrateAgain();
  await done(
    goes.post("/auth/login", { email: "goes@example.com", password: PASSWORD })
  );
  assert.equal(await statusOf(goes, mia), 403);
  assert.deepEqual((await goes.get("/auth/my-profiles")).body.athletes, []);

  assert.equal(await statusOf(stays, mia), 200);
  const { guardians } = await done(coach.get(`/athletes/${mia}/guardians`));
  assert.deepEqual(guardians.map((g) => g.id), [stays.id]);
});

test("they go on with the next child they look after", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const guardian = await registerGuardian("two@example.com", mia);
  await linkGuardian(guardian, leo);

  await done(coach.del(`/athletes/${mia}/guardians/${guardian.id}`));
  assert.equal(await statusOf(guardian, mia), 403);
  assert.equal(await statusOf(guardian, leo), 200);
  const { role, athlete_id } = await me(guardian);
  assert.deepEqual([role, athlete_id], ["athlete", leo]);
});

test("their own profile comes before another child's", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const own = await createChild("Yuki");
  const athlete = await registerInvited(`/athletes/${own}`, "yuki@example.com");
  await linkGuardian(athlete, mia);
  await linkGuardian(athlete, leo);
  await done(
    athlete.post("/auth/switch-role", { role: "athlete", profile_id: mia })
  );

  await done(coach.del(`/athletes/${mia}/guardians/${athlete.id}`));
  assert.equal((await me(athlete)).athlete_id, own);
});

test("a coach who was a guardian is just a coach again", async () => {
  const mia = await createChild("Mia");
  const ken = await createCoach("Ken");
  const parent = await registerInvited(`/admin/coaches/${ken}`, "ken@example.com");
  await linkGuardian(parent, mia);
  await done(
    parent.post("/auth/switch-role", { role: "athlete", profile_id: mia })
  );

  await done(coach.del(`/athletes/${mia}/guardians/${parent.id}`));
  const { role, coach_id, athlete_id } = await me(parent);
  assert.deepEqual([role, coach_id, athlete_id], ["coach", ken, null]);
});

test("a role that an admin has taken away stays away", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const guardian = await registerGuardian("former@example.com", mia);
  await linkGuardian(guardian, leo);
  await done(api.admin.patch(`/admin/users/${guardian.id}`, { role: null }));

  await done(coach.del(`/athletes/${mia}/guardians/${guardian.id}`));
  assert.equal((await me(guardian)).role, null);
});

test("a guardian who is invited again is back in", async () => {
  const mia = await createChild("Mia");
  const guardian = await registerGuardian("again@example.com", mia);
  await done(coach.del(`/athletes/${mia}/guardians/${guardian.id}`));

  const { user } = await linkGuardian(guardian, mia);
  assert.deepEqual([user.role, user.athlete_id], ["athlete", mia]);
  assert.equal(await statusOf(guardian, mia), 200);
});

test("the link that let a guardian in goes with them", async () => {
  const mia = await createChild("Mia");
  const token = await guardianToken(mia);
  const stays = await register({
    email: "kept@example.com",
    guardian_invite_token: token,
  });
  const goes = await register({
    email: "out@example.com",
    guardian_invite_token: token,
  });
  await done(coach.del(`/athletes/${mia}/guardians/${goes.id}`));

  const pasted = await goes.post("/auth/link-guardian", { token });
  assert.equal(pasted.status, 400);
  assert.equal(await statusOf(goes, mia), 403);
  const anew = await api.session().post("/auth/register", {
    email: "out2@example.com",
    password: PASSWORD,
    guardian_invite_token: token,
  });
  assert.equal(anew.status, 400);
  assert.equal(await statusOf(stays, mia), 200);
});

test("a link pasted while waiting counts once they're approved", async () => {
  const mia = await createChild("Mia");
  const parent = await registerWaiting("waits@example.com");
  await linkGuardian(parent, mia);
  assert.equal((await me(parent)).role, null);
  assert.equal(await statusOf(parent, mia), 403);

  const { user } = await approve(parent);
  assert.deepEqual([user.role, user.athlete_id], ["athlete", mia]);
  assert.equal(await statusOf(parent, mia), 200);
});

test("someone waiting for a profile of their own still gets it", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const parent = await registerWaiting("own@example.com", {
    wants_athlete: true,
    requested_club_id: clubId,
  });
  await linkGuardian(parent, mia);
  await linkGuardian(parent, leo);
  await done(coach.del(`/athletes/${mia}/guardians/${parent.id}`));

  const { user } = await approve(parent);
  assert.equal(user.role, "athlete");
  assert.ok(![null, mia, leo].includes(user.athlete_id));
  const { athleteIds } = await done(
    api.admin.get(`/admin/clubs/${clubId}/athletes`)
  );
  assert.ok(athleteIds.includes(user.athlete_id));
});

test("when a profile is deleted, its accounts move on", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const guardian = await registerGuardian("left@example.com", mia);
  await linkGuardian(guardian, leo);
  await done(api.admin.del(`/athletes/${mia}`));
  const { role, athlete_id } = await me(guardian);
  assert.deepEqual([role, athlete_id], ["athlete", leo]);
  assert.equal(await statusOf(guardian, leo), 200);

  // A coach who is deleted is no coach any more.
  const ada = await createCoach("Ada");
  const former = await registerInvited(`/admin/coaches/${ada}`, "ada@example.com");
  assert.equal((await former.get("/athletes")).status, 200);
  await done(api.admin.del(`/admin/coaches/${ada}`));
  assert.equal((await me(former)).role, null);
  assert.equal((await former.get("/athletes")).status, 403);

  assert.equal((await api.admin.del(`/admin/coaches/${ada}`)).status, 404);
});

test("without a link, acting as someone counts for nothing", async () => {
  const mia = await createChild("Mia");
  const guardian = await registerGuardian("loose@example.com", mia);
  await api.query("DELETE FROM nk_user_athletes WHERE user_id = $1", [guardian.id]);
  assert.equal(await statusOf(guardian, mia), 403);
  assert.equal((await me(guardian)).role, null);

  const jun = await createCoach("Jun");
  const former = await registerInvited(`/admin/coaches/${jun}`, "jun@example.com");
  assert.equal((await former.get("/athletes")).status, 200);
  await api.query("DELETE FROM nk_user_coaches WHERE user_id = $1", [former.id]);
  assert.equal((await former.get("/athletes")).status, 403);
  assert.equal(await statusOf(former, mia), 403);

  const { referee: rei } = await done(
    api.admin.post("/admin/referees", { first_name: "Rei", last_name: "Test" })
  );
  const referee = await registerInvited(`/admin/referees/${rei.id}`, "rei@example.com");
  assert.equal((await me(referee)).role, "referee");
  await api.query("DELETE FROM nk_user_referees WHERE user_id = $1", [referee.id]);
  const { role, referee_id } = await me(referee);
  assert.deepEqual([role, referee_id], [null, null]);
});

test("the guardian link ends with the account, too", async () => {
  for (const [name, end] of [
    ["deleted", (id) => api.admin.del(`/admin/users/${id}`)],
    ["disabled", (id) => api.admin.patch(`/admin/users/${id}`, { status: "disabled" })],
  ]) {
    const child = await createChild("Mia");
    const token = await guardianToken(child);
    const guardian = await register({
      email: `${name}@example.com`,
      guardian_invite_token: token,
    });
    await done(end(guardian.id));
    const { status } = await api.session().post("/auth/register", {
      email: `${name}-again@example.com`,
      password: PASSWORD,
      guardian_invite_token: token,
    });
    assert.equal(status, 400);
  }
});

test("turning an account off and on brings back nothing that was deleted", async () => {
  const former = await registerWaiting("offandon@example.com", {
    wants_coach: true,
    requested_club_id: clubId,
  });
  const { user } = await approve(former);
  assert.equal((await former.get("/athletes")).status, 200);
  await done(api.admin.del(`/admin/coaches/${user.coach_id}`));

  const offAndOn = async () => {
    await done(api.admin.patch(`/admin/users/${former.id}`, { status: "disabled" }));
    await approve(former);
    assert.equal((await me(former)).role, null);
    assert.equal((await former.get("/athletes")).status, 403);
  };
  await offAndOn();
  // What an account that was approved before this version still says.
  await api.query("UPDATE nk_users SET wants_coach = TRUE WHERE id = $1", [former.id]);
  await api.migrateAgain();
  await offAndOn();
});

test("an account that is turned off can't switch profile", async () => {
  const mia = await createChild("Mia");
  const guardian = await registerGuardian("off@example.com", mia);
  await done(
    api.admin.patch(`/admin/users/${guardian.id}`, { status: "disabled" })
  );
  const switched = await guardian.post("/auth/switch-role", {
    role: "athlete",
    profile_id: mia,
  });
  assert.equal(switched.status, 403);
});

test("an account's role comes with its first profile and goes with its last", async () => {
  const leo = await createChild("Leo");
  const kim = await createCoach("Kim");
  const account = await registerWaiting("roles@example.com");
  await approve(account);
  assert.equal((await me(account)).role, null);

  const saved = await link(account, "athletes", { athleteIds: [leo] });
  assert.deepEqual(saved.athleteIds, [leo]);
  assert.equal(saved.user.role, "athlete");
  assert.equal(await statusOf(account, leo), 200);

  // A second one doesn't change who they're acting as...
  await link(account, "coaches", { coachIds: [kim] });
  assert.equal((await me(account)).role, "athlete");
  // ...until it's the only one left.
  await link(account, "athletes", { athleteIds: [] });
  assert.equal((await me(account)).role, "coach");

  await link(account, "coaches", { coachIds: [] });
  assert.equal((await me(account)).role, null);
  assert.equal((await account.get("/athletes")).status, 403);
});

test("no role stays no role where it's there for a reason", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const save = async (account, athleteIds) =>
    (await link(account, "athletes", { athleteIds })).user.role;

  // An admin, who sees everything that way.
  assert.equal(await save(await me(api.admin), [leo]), null);
  await save(await me(api.admin), []);

  // Someone whose role an admin has taken away.
  const former = await registerWaiting("taken@example.com");
  await approve(former);
  assert.equal(await save(former, [mia]), "athlete");
  await done(api.admin.patch(`/admin/users/${former.id}`, { role: null }));
  assert.equal(await save(former, [mia, leo]), null);

  // Someone who still has to be approved, and gets it then.
  const waiting = await registerWaiting("waiting@example.com");
  assert.equal(await save(waiting, [mia]), null);
  await approve(waiting);
  assert.equal((await me(waiting)).role, "athlete");
});

test("an admin's own role survives a change of profile", async () => {
  const child = await createChild("Mia");
  const [wrong, right] = [await createCoach("Wrong"), await createCoach("Right")];
  const admin = await registerInvited(`/admin/coaches/${wrong}`, "boss@example.com");
  await done(api.admin.patch(`/admin/users/${admin.id}`, { is_admin: true }));

  // The Users page saves each tap by itself: one off, then the other on.
  await link(admin, "coaches", { coachIds: [] });
  const { user } = await link(admin, "coaches", { coachIds: [right] });
  assert.deepEqual([user.role, user.coach_id], ["coach", right]);

  // The role that admins had before is_admin existed.
  await api.query("UPDATE nk_users SET role = 'admin' WHERE id = $1", [admin.id]);
  assert.equal((await linkGuardian(admin, child)).user.role, "admin");
});

test("two changes to an account at the same moment both count", async () => {
  const mia = await createChild("Mia");
  const kim = await createCoach("Kim");
  const account = await registerWaiting("busy@example.com");
  await approve(account);

  for (let round = 0; round < 25; round++) {
    await link(account, "coaches", { coachIds: [] });
    await link(account, "athletes", { athleteIds: [mia] });
    await Promise.all([
      link(account, "athletes", { athleteIds: [] }),
      link(account, "coaches", { coachIds: [kim] }),
    ]);
    // As stored: a pointer left behind is a link again after the next deploy.
    const [row] = await api.query(
      "SELECT role, athlete_id, coach_id FROM nk_users WHERE id = $1",
      [account.id]
    );
    assert.deepEqual(row, { role: "coach", athlete_id: null, coach_id: kim });
  }
});

test("a club's fixed menu is for those acting as its athletes", async () => {
  const mia = await createChild("Mia");
  const menu = ["schedule", "grades", "more"];
  await done(
    api.admin.put(`/admin/clubs/${clubId}/athletes`, { athleteIds: [mia] })
  );
  await done(
    api.admin.patch(`/admin/clubs/${clubId}`, { forced_nav_tabs: menu })
  );
  const parent = await registerInvited(
    `/admin/coaches/${await createCoach("Max")}`,
    "max@example.com"
  );
  await linkGuardian(parent, mia);
  assert.equal((await me(parent)).club_forced_nav_tabs, null);

  await done(
    parent.post("/auth/switch-role", { role: "athlete", profile_id: mia })
  );
  assert.deepEqual((await me(parent)).club_forced_nav_tabs, menu);
});

test("what's meant for one child never lands on another", async () => {
  const [mia, leo] = [await createChild("Mia"), await createChild("Leo")];
  const today = new Date().toISOString().slice(0, 10);
  const { event } = await done(
    api.admin.post("/events", {
      title: "Class for both",
      event_type: "training",
      start_date: today,
      end_date: today,
      athlete_ids: [mia, leo],
    })
  );
  const guardian = await registerGuardian("both@example.com", mia);
  await linkGuardian(guardian, leo);
  const showingMia = guardian.as(`${guardian.id}:athlete:${mia}`);
  const mark = (session) =>
    session.patch(`/events/${event.id}/status`, { status: "completed" });
  const marks = async () =>
    (
      await api.query(
        `SELECT athlete_id FROM nk_event_athlete_status
         WHERE event_id = $1 AND status = 'completed' ORDER BY athlete_id`,
        [event.id]
      )
    ).map((row) => row.athlete_id);

  assert.equal((await mark(showingMia)).status, 200);
  assert.deepEqual(await marks(), [mia]);

  // The account moves on to Leo while that screen is still open.
  await done(coach.del(`/athletes/${mia}/guardians/${guardian.id}`));
  assert.equal((await mark(showingMia)).status, 403);
  assert.equal((await showingMia.get("/events")).status, 403);
  assert.deepEqual(await marks(), [mia]);

  // An app from before this doesn't say who it's showing.
  assert.equal((await mark(guardian)).status, 200);
  assert.deepEqual(await marks(), [mia, leo]);
});
