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
