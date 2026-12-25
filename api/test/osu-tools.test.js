const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi } = require("./helpers/api");

// Osu's tools, called directly, in the database of the API under test.

let api, tools, pool;
before(async () => {
  api = await startApi();
  const [{ name }] = await api.query("SELECT current_database() AS name");
  process.env.DB_NAME = name;
  pool = require("../src/db/pool");
  ({ tools } = require("../src/mcp/tools"));
});
after(async () => {
  await pool?.end();
  await api?.stop();
});
const osu = (name, input) =>
  tools.find((tool) => tool.name === name).handler(input);

test("a club that Osu makes has its event types at once", async () => {
  const { club } = await osu("create_club", { name: "Osu's club" });
  const { body } = await api.admin.get(`/event-types?club_id=${club.id}`);
  assert.ok(body.types.some((type) => type.key === "training"));
});

test("an event that Osu makes gets the club of who takes part", async () => {
  const { club } = await api.admin
    .post("/admin/clubs", { name: "Dojo" })
    .then(({ body }) => body);
  const { athlete } = await api.admin
    .post("/athletes", { first_name: "Mia", last_name: "Test" })
    .then(({ body }) => body);
  await api.query(
    "INSERT INTO nk_athlete_clubs (athlete_id, club_id) VALUES ($1, $2)",
    [athlete.id, club.id]
  );
  const { event } = await osu("create_event", {
    title: "Class",
    event_type: "training",
    start_date: "2030-01-07",
    end_date: "2030-01-07",
  });
  const clubOf = async () =>
    (await api.query("SELECT club_id FROM nk_events WHERE id = $1", [event.id]))[0]
      .club_id;
  assert.equal(await clubOf(), null);

  const { status } = await api.admin.put(`/events/${event.id}/athletes`, {
    athlete_ids: [athlete.id],
  });
  assert.equal(status, 200);
  assert.equal(await clubOf(), club.id);
});
