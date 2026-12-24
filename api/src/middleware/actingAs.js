const { personKey } = require("../utils/userFields");

// The app says with every request who the screen is showing. If the account
// has become someone else since - removed as a guardian, or switched on
// another phone - the request wasn't meant for whoever it is now: a mark
// would go to the brother or sister. Refused, the app finds out who it is
// and starts over (AuthContext.tsx). Apps from before this don't say.
function actingAs(req, res, next) {
  const shown = req.get("X-Acting-As");
  if (req.user && shown && shown !== personKey(req.user)) {
    return res.status(403).json({
      error: { message: "This account is acting as someone else now" },
    });
  }
  next();
}

module.exports = actingAs;
