const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { freePort } = require("./helpers/api");

// scripts/release.sh on a server of its own: a small API in a git checkout,
// with a stand-in for pm2 that starts it.

const RELEASE = path.join(__dirname, "../../scripts/release.sh");
const API = `const commit = require("child_process").execSync("git rev-parse HEAD");
require("http")
  .createServer((req, res) => res.end(process.env.VERSION + " " + commit))
  .listen(process.env.TEST_PORT);`;
// Notes which screens are live at the moment it's asked to restart the API.
const PM2 = `#!/usr/bin/env bash
cat frontend/index.html >> restarts
[ -f stuck ] || { [ -f pid ] && kill "$(cat pid)"; }
VERSION=$(cat api/version) nohup node api/index.js > /dev/null 2>&1 &
echo $! > pid`;

let dir, server, env, port;
const git = (...args) =>
  execFileSync("git", args, { cwd: server, encoding: "utf8" }).trim();
const read = (file) => fs.readFileSync(path.join(server, file), "utf8");
function write(file, text) {
  fs.mkdirSync(path.dirname(path.join(server, file)), { recursive: true });
  fs.writeFileSync(path.join(server, file), text, { mode: 0o755 });
}
const running = () =>
  fetch(`http://127.0.0.1:${port}`)
    .then((res) => res.text())
    .then((text) => text.split(" ")[0]);

// A commit with this version of the API, and its screens as they arrive.
function prepare(version, files = {}) {
  write("api/version", version);
  write("api/index.js", API);
  write(
    "api/package.json",
    JSON.stringify({ name: "x", scripts: { migrate: "node -e ''" } })
  );
  for (const [file, text] of Object.entries(files)) write(file, text);
  git("add", "api");
  git("commit", "-qm", version);
  const commit = git("rev-parse", "HEAD");
  write(`frontend-next/${commit}/index.html`, version);
  write(`frontend-next/${commit}/assets/${version}.js`, version);
  return commit;
}
const release = (commit) =>
  spawnSync("bash", [RELEASE, commit], { env, encoding: "utf8" });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-"));
  server = path.join(dir, "server");
  fs.mkdirSync(path.join(dir, "bin"));
  fs.mkdirSync(server);
  fs.writeFileSync(path.join(dir, "bin/pm2"), PM2, { mode: 0o755 });
  port = await freePort();
  env = {
    ...process.env,
    PATH: `${dir}/bin:${process.env.PATH}`,
    APP_ROOT: server,
    HEALTH_URL: `http://127.0.0.1:${port}`,
    HEALTH_TRIES: "4",
    TEST_PORT: String(port),
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "test");
  git("config", "user.email", "test@example.com");
  write("frontend/index.html", "none");
  const { status, stdout, stderr } = release(prepare("old"));
  assert.equal(status, 0, stdout + stderr);
  assert.equal(await running(), "old");
});
afterEach(() => {
  try {
    process.kill(Number(read("pid")));
  } catch {
    // It didn't get that far.
  }
  fs.rmSync(dir, { recursive: true });
});

// The next version arrives while the old one is live.
function arrives(files) {
  const old = git("rev-parse", "HEAD");
  const next = prepare("new", files);
  git("checkout", "-q", "-B", "main", old);
  return { old, next };
}

test("the new screens go live after the new API", async () => {
  const { next } = arrives();
  const { status, stdout, stderr } = release(next);
  assert.equal(status, 0, stdout + stderr);
  assert.equal(await running(), "new");
  assert.equal(read("frontend/index.html"), "new");
  assert.equal(read("restarts"), "none" + "old");
  assert.equal(git("rev-parse", "main"), next);
  // The page from before may still be open somewhere.
  assert.deepEqual(fs.readdirSync(path.join(server, "frontend/assets")), [
    "new.js",
    "old.js",
  ]);
  assert.equal(fs.existsSync(path.join(server, "frontend-next")), false);
});

test("an API that doesn't start is replaced by the old one", async () => {
  const { old, next } = arrives({
    "api/index.js": "process.exit(1)",
    // npm would like to bring this one up to date, in the way of the old one.
    "api/package-lock.json": JSON.stringify({ name: "y", lockfileVersion: 3 }),
  });
  const { status, stdout } = release(next);
  assert.equal(status, 1);
  assert.match(stdout, /FAILED/);
  assert.doesNotMatch(stdout, /look at the server/);
  assert.equal(await running(), "old");
  assert.equal(read("frontend/index.html"), "old");
  assert.equal(git("rev-parse", "main"), old);
});

test("an old API that doesn't stop isn't taken for the new one", async () => {
  const { old, next } = arrives();
  write("stuck", "");
  const pid = read("pid");
  const { status, stdout } = release(next);
  process.kill(Number(pid));
  assert.equal(status, 1);
  assert.match(stdout, /No answer from the API of/);
  assert.equal(read("frontend/index.html"), "old");
  assert.equal(git("rev-parse", "main"), old);
});

test("packages that can't be installed leave the old version running", async () => {
  const { old, next } = arrives({ "api/package.json": "{ not json" });
  const pid = read("pid");
  assert.notEqual(release(next).status, 0);
  assert.equal(read("pid"), pid);
  assert.equal(await running(), "old");
  assert.equal(read("frontend/index.html"), "old");
  assert.equal(git("rev-parse", "main"), old);
});

test("a migration that fails leaves the old version running", async () => {
  const { old, next } = arrives({
    "api/package.json": JSON.stringify({ scripts: { migrate: "exit 1" } }),
  });
  const pid = read("pid");
  assert.equal(release(next).status, 1);
  assert.equal(read("pid"), pid);
  assert.equal(read("frontend/index.html"), "old");
  assert.equal(git("rev-parse", "main"), old);
});

test("nothing happens without the new screens", async () => {
  const { old, next } = arrives();
  fs.rmSync(path.join(server, "frontend-next", next), { recursive: true });
  const pid = read("pid");
  assert.equal(release(next).status, 1);
  assert.equal(read("pid"), pid);
  assert.equal(git("rev-parse", "main"), old);
});
