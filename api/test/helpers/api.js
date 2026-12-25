// Runs the real API against a database of its own, so a test can create,
// change and delete whatever it needs. startApi() creates an empty
// database, runs the real migration script on it and starts src/index.js
// on a free port; stop() removes all of it again.
//
// Only the host, port, user and password are taken from .env (or the
// environment) - the database named there is never opened. That user
// needs the right to create databases, see "Testing" in README.md.
require("dotenv").config({ path: `${__dirname}/../../.env` });

const { spawn, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createServer } = require("node:net");
const path = require("node:path");
const { Client, Pool } = require("pg");

const API_DIR = path.join(__dirname, "../..");
const PASSWORD = "password123";

function connection(database) {
  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database,
  };
}

// CREATE/DROP DATABASE can't run from inside the database in question, so
// both go through the server's own "postgres" one.
async function onServer(sql) {
  const client = new Client(connection("postgres"));
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function runMigrations(env) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["scripts/migrate.js"],
    { cwd: API_DIR, env, encoding: "utf8" }
  );
  // The knowledge base tables need the optional pgvector extension, which
  // an empty database doesn't have (see migrate.js) - anything else that
  // fails is a broken migration.
  const failures = stderr
    .split("\n")
    .filter((line) => line.startsWith("Migration statement failed"))
    .filter((line) => !/"vector"|"nk_kb_chunks"/.test(line));
  if (failures.length > 0 || !/migration statements/.test(stdout + stderr)) {
    throw new Error(`npm run migrate exited with ${status}:\n${stdout}${stderr}`);
  }
}

// One browser's worth of requests: keeps the session cookie between
// calls and hands back { status, body } instead of throwing, since most
// tests are about which status comes back.
function createSession(baseUrl) {
  let cookie = null;

  async function request(url, { headers, ...options } = {}) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      ...options,
      headers: { ...headers, ...(cookie && { cookie }) },
    });
    for (const value of res.headers.getSetCookie()) {
      if (value.startsWith("session=")) cookie = value.split(";")[0];
    }
    return res;
  }

  async function send(method, url, body, shownPerson) {
    const headers = {};
    if (shownPerson) headers["x-acting-as"] = shownPerson;
    const isForm = body instanceof FormData; // fetch says so by itself
    if (body !== undefined && !isForm) {
      headers["content-type"] = "application/json";
    }
    const res = await request(url, {
      method,
      headers,
      body: body === undefined || isForm ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const methods = (shownPerson) => ({
    get: (url) => send("GET", url, undefined, shownPerson),
    post: (url, body = {}) => send("POST", url, body, shownPerson),
    put: (url, body) => send("PUT", url, body, shownPerson),
    patch: (url, body) => send("PATCH", url, body, shownPerson),
    del: (url) => send("DELETE", url, undefined, shownPerson),
  });
  return {
    ...methods(),
    // The same session, from a screen that's showing this person (personKey).
    as: methods,
    // For what isn't JSON: takes and returns the same as fetch().
    request,
    cookie: () => cookie,
  };
}

async function startApi() {
  const database = `nk_test_${process.pid}_${randomBytes(4).toString("hex")}`;
  const port = await freePort();
  const env = {
    ...process.env,
    DB_NAME: database,
    PORT: String(port),
    NODE_ENV: "test",
    JWT_SECRET: "only-used-by-the-tests",
  };

  await onServer(`CREATE DATABASE ${database}`).catch((err) => {
    if (err.code === "42501") {
      err.message += ` - the tests need it: ALTER ROLE ${process.env.DB_USER} CREATEDB;`;
    }
    throw err;
  });
  // What "today" is, a test and the database have to agree on.
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  await onServer(`ALTER DATABASE ${database} SET timezone TO '${timeZone}'`);
  const db = new Pool(connection(database));
  let server = null;
  let output = "";

  async function stop() {
    if (server && server.exitCode === null) {
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await exited;
    }
    await db.end();
    // Not WITH (FORCE): Postgres may be vacuuming in there, and that would
    // take the right to end its processes. A plain DROP stops that by itself.
    await onServer(`DROP DATABASE IF EXISTS ${database}`);
  }

  try {
    runMigrations(env);

    server = spawn(process.execPath, ["src/index.js"], { cwd: API_DIR, env });
    server.stdout.on("data", (chunk) => (output += chunk));
    server.stderr.on("data", (chunk) => (output += chunk));

    const baseUrl = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15000;
    let up = false;
    while (!up) {
      if (server.exitCode !== null || Date.now() > deadline) {
        throw new Error(`The API did not start:\n${output}`);
      }
      up = await fetch(`${baseUrl}/api/health`).then(
        (res) => res.ok,
        () => false
      );
      if (!up) await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // The first account on an empty installation becomes the admin.
    const admin = createSession(baseUrl);
    await admin.post("/auth/register", {
      email: "admin@example.com",
      password: PASSWORD,
    });

    return {
      baseUrl,
      admin,
      session: () => createSession(baseUrl),
      query: async (sql, params) => (await db.query(sql, params)).rows,
      // Every deploy runs them again, on top of what's there by then.
      migrate: () => runMigrations(env),
      // Everything the API printed, for "why did this return 500?".
      output: () => output,
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

module.exports = { startApi, freePort, PASSWORD };
