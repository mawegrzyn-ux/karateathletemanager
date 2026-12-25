const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const path = require("node:path");
const { startApi, freePort } = require("./helpers/api");

// What a release waits for before the new screens go live.

test("the health check says which version is running", async () => {
  const api = await startApi();
  try {
    const { status, body } = await api.admin.get("/health");
    const version = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: __dirname,
      encoding: "utf8",
    }).trim();
    assert.equal(status, 200);
    assert.deepEqual(body, { status: "ok", version });
  } finally {
    await api.stop();
  }
});

test("without a database the health check fails", async () => {
  const [port, nothingThere] = [await freePort(), await freePort()];
  const server = spawn(process.execPath, ["src/index.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      DB_HOST: "127.0.0.1",
      DB_PORT: String(nothingThere),
      JWT_SECRET: "only-used-by-the-tests",
    },
  });
  try {
    await new Promise((resolve) => server.stdout.once("data", resolve));
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).status, "no database");
  } finally {
    server.kill();
  }
});
