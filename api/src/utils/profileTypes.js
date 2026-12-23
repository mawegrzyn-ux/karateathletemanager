// Which tables belong to each kind of profile. Spelled out rather than
// built from the type ("nk_user_" + type + "s"): that gave nk_user_coachs,
// a table that doesn't exist, so every coach invite failed.
const PROFILE_TYPES = {
  athlete: {
    table: "nk_athletes",
    idColumn: "athlete_id",
    userTable: "nk_user_athletes",
    clubTable: "nk_athlete_clubs",
  },
  coach: {
    table: "nk_coaches",
    idColumn: "coach_id",
    userTable: "nk_user_coaches",
    clubTable: "nk_coach_clubs",
  },
  // Referees have no club membership anywhere in the app.
  referee: {
    table: "nk_referees",
    idColumn: "referee_id",
    userTable: "nk_user_referees",
    clubTable: null,
  },
};

module.exports = { PROFILE_TYPES };
