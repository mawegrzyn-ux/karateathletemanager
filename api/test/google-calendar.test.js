const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { startApi } = require("./helpers/api");

let api;
before(async () => {
  api = await startApi();
});
after(() => api?.stop());

// Google sends people back to the API, which sends them on to a page.
async function sentOnTo(session) {
  const res = await session.request("/google-calendar/callback?error=access_denied", {
    redirect: "manual",
  });
  assert.equal(res.status, 302);
  return new URL(
    res.headers.get("location").replace(/^undefined/, ""),
    "http://app.test"
  );
}

test("coming back from Google ends on the calendar page", async () => {
  const app = readFileSync(path.join(__dirname, "../../app/src/App.tsx"), "utf8");
  const { pathname, search } = await sentOnTo(api.admin);
  assert.equal(search, "?error=1");
  assert.ok(
    app.includes(`path="${pathname}"`),
    `the app has no page at ${pathname}`
  );
});

test("someone who isn't signed in any more is sent to log in", async () => {
  const { pathname } = await sentOnTo(api.session());
  assert.equal(pathname, "/login");
});

test("someone who leaves a class doesn't take it off the others' calendars", async () => {
  const done = async (request) => {
    const { status, body } = await request;
    assert.ok(status < 300, JSON.stringify(body));
    return body;
  };
  await done(api.admin.post("/admin/clubs", { name: "Test club" }));
  const athletes = [];
  for (const first_name of ["Mia", "Ben"]) {
    const { athlete } = await done(
      api.admin.post("/athletes", { first_name, last_name: "Test" })
    );
    // Connected to Google, but their access has run out, so nothing is sent.
    await api.query(
      `WITH person AS (
         INSERT INTO nk_users (email, password_hash) VALUES ($1, 'x') RETURNING id
       ), account AS (
         INSERT INTO nk_google_calendar_accounts
           (user_id, access_token, refresh_token, token_expires_at)
         SELECT id, 'x', 'x', NOW() - INTERVAL '1 day' FROM person
       )
       INSERT INTO nk_user_athletes (user_id, athlete_id) SELECT id, $2 FROM person`,
      [`${first_name}@example.com`, athlete.id]
    );
    athletes.push(athlete.id);
  }
  const [mia, ben] = athletes;
  const { event } = await done(
    api.admin.post("/events", {
      title: "Class",
      event_type: "training",
      start_date: "2099-03-02",
      end_date: "2099-03-02",
      athlete_ids: athletes,
    })
  );
  const linked = async () =>
    (
      await api.query(
        `SELECT ua.athlete_id FROM nk_google_calendar_events
         JOIN nk_user_athletes ua USING (user_id) ORDER BY ua.athlete_id`
      )
    ).map((r) => r.athlete_id);
  // Trying to send the new class has found out that the access has run out.
  const outOfAccess = () =>
    api.query("SELECT 1 FROM nk_google_calendar_accounts WHERE needs_reauth");
  while ((await outOfAccess()).length < 2);
  await api.query("UPDATE nk_google_calendar_accounts SET needs_reauth = FALSE");
  await api.query(
    `INSERT INTO nk_google_calendar_events (user_id, event_id, google_event_id)
     SELECT user_id, $1, 'google-' || user_id FROM nk_google_calendar_accounts`,
    [event.id]
  );
  assert.deepEqual(await linked(), [mia, ben]);

  await done(api.admin.put(`/events/${event.id}/athletes`, { athlete_ids: [ben] }));
  for (let i = 0; i < 100 && (await linked()).includes(mia); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(await linked(), [ben]);
});
