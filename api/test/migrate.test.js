const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startApi } = require("./helpers/api");
const { migrate } = require("../scripts/migrate");

let api, db;
before(async () => {
  api = await startApi();
  db = await api.connect();
});
after(async () => {
  db?.release();
  await api?.stop();
});

const styles = async () =>
  (await api.query("SELECT name FROM nk_karate_styles ORDER BY name")).map(
    (row) => row.name
  );

test("the next release leaves alone what an admin has changed since", async () => {
  const before = await styles();
  await api.query("DELETE FROM nk_karate_styles WHERE name = 'Wado-ryu'");
  api.migrate();
  assert.deepEqual(
    await styles(),
    before.filter((name) => name !== "Wado-ryu")
  );
});

test("on a database from before, all of them run once more", async () => {
  await api.migrateAgain();
  assert.ok((await styles()).includes("Wado-ryu"));
  assert.equal(await migrate(db), 0);
});

test("one that fails is undone, and ends the run", async () => {
  const entries = [
    "CREATE TABLE test_first (id INTEGER)",
    "CREATE TABLE test_second (id INTEGER); SELECT nothing FROM nowhere",
    "CREATE TABLE test_third (id INTEGER)",
  ];
  const tables = async () =>
    (
      await api.query(
        "SELECT tablename FROM pg_tables WHERE tablename LIKE 'test%' ORDER BY 1"
      )
    ).map((row) => row.tablename);

  await assert.rejects(
    migrate(db, entries),
    /^Error: Migration 2 \(CREATE TABLE test_second .*failed: .*"nowhere"/
  );
  assert.deepEqual(await tables(), ["test_first"]);

  entries[1] = "CREATE TABLE test_second (id INTEGER)";
  assert.equal(await migrate(db, entries), 2);
  assert.deepEqual(await tables(), ["test_first", "test_second", "test_third"]);
});

test("the same text twice runs twice", async () => {
  const add = "INSERT INTO test_twice VALUES (1)";
  const entries = ["CREATE TABLE test_twice (id INTEGER)", add, add];
  assert.equal(await migrate(db, entries), 3);
  assert.equal(await migrate(db, entries), 0);
  assert.equal((await api.query("SELECT * FROM test_twice")).length, 2);
});

test("one that needs a missing extension waits for it", async () => {
  const entries = [
    { extension: "pg_trgm", sql: "CREATE TABLE test_waits (id INTEGER)" },
    "CREATE TABLE test_goes_on (id INTEGER)",
  ];
  assert.equal(await migrate(db, entries), 1);
  await api.query("CREATE EXTENSION pg_trgm");
  assert.equal(await migrate(db, entries), 1);
});
