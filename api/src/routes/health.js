const { execFileSync } = require("child_process");
const { Router } = require("express");
const pool = require("../db/pool");

const router = Router();

// The commit this process was started from, so that a release can be seen to
// have arrived. Read once: a later checkout doesn't change what is running.
let version = null;
try {
  version = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: __dirname,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  // Not a git checkout.
}

router.get("/", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", version });
  } catch (err) {
    console.error("Health check:", err.message);
    res.status(503).json({ status: "no database", version });
  }
});

module.exports = router;
