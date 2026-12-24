const pool = require("../db/pool");
const { verifySession } = require("../utils/jwt");
const { findUser } = require("../utils/userFields");

// Attaches req.user from the session cookie (or null). Never blocks by
// itself — routes that need a logged-in/authorized user use authorize().
async function auth(req, res, next) {
  const token = req.cookies?.session;
  const payload = token ? verifySession(token) : null;

  if (!payload) {
    req.user = null;
    return next();
  }

  try {
    req.user = await findUser(pool, payload.id);
  } catch (err) {
    console.error(err);
    req.user = null;
  }

  next();
}

module.exports = auth;
