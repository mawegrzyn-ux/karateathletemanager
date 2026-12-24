const { PROFILE_TYPES } = require("./profileTypes");

// The active profile, as long as the account is still linked to it. The
// link is what gives access, so removing that is all it takes to end it:
// a nk_users.athlete_id/coach_id/referee_id without one reads as empty.
function activeProfile(type) {
  const { idColumn, userTable } = PROFILE_TYPES[type];
  return `(SELECT ${idColumn} FROM ${userTable}
           WHERE user_id = nk_users.id AND ${idColumn} = nk_users.${idColumn})`;
}
const ATHLETE_ID = activeProfile("athlete");
const COACH_ID = activeProfile("coach");
const REFEREE_ID = activeProfile("referee");

// Shared SELECT/RETURNING column list for nk_users, used everywhere a
// user row is read or written back to the client. role is empty as well
// when it rests on a profile the account is no longer linked to: many
// routes let any coach in without asking which one. athlete_name/coach_name
// reflect whichever profile is currently active (nk_users.athlete_id/
// coach_id), used to label the "acting as" banner in the app header.
// athlete_photo_url/coach_photo_url/referee_photo_url are that profile's
// own photo (distinct from nk_users.photo_url, the account's own) - used
// for the bottom-nav Profile tab's avatar so it shows the athlete/coach/
// referee's actual photo rather than falling back to initials.
// wants_athlete/date_of_birth are exposed so the client can tell a
// pending join-link registrant is athlete-only before their role/
// athlete_id are set, and so they can stage their DOB ahead of admin
// approval.
// nav_tabs is the user's own bottom-nav tab customization (NULL = role
// default). club_forced_nav_tabs resolves any club the active athlete
// profile belongs to that has set a forced menu for all its athletes
// (nk_clubs.forced_nav_tabs) - the client treats this as taking priority
// over the user's own nav_tabs when non-null. Only ever populated for
// someone acting as an athlete (a coach/admin/etc. isn't subject to a
// club's athlete-menu override), and arbitrarily picks the first such
// club if the athlete belongs to more than one with an override set.
const USER_SELECT_FIELDS = `
  id, email, status, is_admin,
  CASE
    WHEN role = 'athlete' AND athlete_id IS DISTINCT FROM ${ATHLETE_ID} THEN NULL
    WHEN role = 'coach' AND coach_id IS DISTINCT FROM ${COACH_ID} THEN NULL
    WHEN role = 'referee' AND referee_id IS DISTINCT FROM ${REFEREE_ID} THEN NULL
    ELSE role
  END AS role,
  ${ATHLETE_ID} AS athlete_id, ${COACH_ID} AS coach_id, ${REFEREE_ID} AS referee_id,
  first_name, last_name, phone, photo_url, date_of_birth, wants_athlete,
  nav_tabs,
  (SELECT first_name || ' ' || last_name FROM nk_athletes WHERE id = ${ATHLETE_ID}) AS athlete_name,
  (SELECT first_name || ' ' || last_name FROM nk_coaches WHERE id = ${COACH_ID}) AS coach_name,
  (SELECT first_name || ' ' || last_name FROM nk_referees WHERE id = ${REFEREE_ID}) AS referee_name,
  (SELECT photo_url FROM nk_athletes WHERE id = ${ATHLETE_ID}) AS athlete_photo_url,
  (SELECT photo_url FROM nk_coaches WHERE id = ${COACH_ID}) AS coach_photo_url,
  (SELECT photo_url FROM nk_referees WHERE id = ${REFEREE_ID}) AS referee_photo_url,
  (SELECT c.forced_nav_tabs FROM nk_athlete_clubs ac JOIN nk_clubs c ON c.id = ac.club_id
   WHERE nk_users.role = 'athlete' AND ac.athlete_id = ${ATHLETE_ID}
     AND c.forced_nav_tabs IS NOT NULL LIMIT 1) AS club_forced_nav_tabs
`;

async function findUser(db, id) {
  const { rows } = await db.query(
    `SELECT ${USER_SELECT_FIELDS} FROM nk_users WHERE id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

// Who an account is acting as. The same string as personKey() in the app's
// localData.ts, which it's compared with (middleware/actingAs.js) - and
// phones keep running an older app for a while, so it can't just change.
function personKey(user) {
  const profileId = {
    athlete: user.athlete_id,
    coach: user.coach_id,
    referee: user.referee_id,
  };
  return [user.id, user.role, profileId[user.role]].join(":");
}

module.exports = { USER_SELECT_FIELDS, findUser, personKey };
