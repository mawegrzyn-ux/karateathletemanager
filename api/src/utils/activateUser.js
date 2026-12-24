const { settleActiveProfile } = require("./activeProfile");

async function activateUser(client, user) {
  let athleteId = user.athlete_id;
  let coachId = user.coach_id;
  let refereeId = user.referee_id;

  if (user.wants_athlete && !athleteId) {
    const { rows } = await client.query(
      `INSERT INTO nk_athletes (first_name, last_name, email, phone, photo_url, date_of_birth)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        user.first_name || "",
        user.last_name || "",
        user.email,
        user.phone,
        user.photo_url,
        user.date_of_birth,
      ]
    );
    athleteId = rows[0].id;
    await client.query(
      `INSERT INTO nk_user_athletes (user_id, athlete_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user.id, athleteId]
    );
    if (user.requested_club_id) {
      await client.query(
        `INSERT INTO nk_athlete_clubs (athlete_id, club_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [athleteId, user.requested_club_id]
      );
    }
  }

  if (user.wants_coach && !coachId) {
    const { rows } = await client.query(
      `INSERT INTO nk_coaches (first_name, last_name, email, phone)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [user.first_name || "", user.last_name || "", user.email, user.phone]
    );
    coachId = rows[0].id;
    await client.query(
      `INSERT INTO nk_user_coaches (user_id, coach_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user.id, coachId]
    );
    if (user.requested_club_id) {
      await client.query(
        `INSERT INTO nk_coach_clubs (coach_id, club_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [coachId, user.requested_club_id]
      );
    }
  }

  if (user.wants_referee && !refereeId) {
    const { rows } = await client.query(
      `INSERT INTO nk_referees (first_name, last_name, email, phone)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [user.first_name || "", user.last_name || "", user.email, user.phone]
    );
    refereeId = rows[0].id;
    await client.query(
      `INSERT INTO nk_user_referees (user_id, referee_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user.id, refereeId]
    );
  }

  const autoRole = coachId
    ? "coach"
    : athleteId
      ? "athlete"
      : refereeId
        ? "referee"
        : null;

  // What they asked for is only made once. Turning an account off and on again
  // would otherwise make a coach who was deleted a coach again.
  const { rows } = await client.query(
    `UPDATE nk_users SET
       athlete_id = COALESCE(athlete_id, $1),
       coach_id   = COALESCE(coach_id, $2),
       referee_id = COALESCE(referee_id, $3),
       role       = COALESCE(role, $4),
       wants_athlete = FALSE, wants_coach = FALSE, wants_referee = FALSE,
       updated_at = NOW()
     WHERE id = $5
     RETURNING id, email, role, status, is_admin, athlete_id, coach_id, referee_id,
               first_name, last_name, phone`,
    [athleteId, coachId, refereeId, autoRole, user.id]
  );

  // Somebody who only pasted a guardian link while they waited is that child
  // from here on.
  return { ...rows[0], ...(await settleActiveProfile(client, user.id)) };
}

module.exports = { activateUser };
