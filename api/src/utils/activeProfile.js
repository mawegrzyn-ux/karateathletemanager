// Call after changing which profiles an account is linked to, in the same
// transaction. It goes on acting as the same person if it still can;
// otherwise it moves to the next profile it has - its own before one it
// guards, then one in another role - or, with none left, to nobody. An
// account that was nobody becomes the first one it's linked to. Returns who
// it is now.
//
// Leaving the old pointer in place wouldn't do any harm by itself
// (userFields.js ignores one without a link), but migrate.js creates the
// missing link for it on the next deploy.
async function settleActiveProfile(client, userId) {
  // A second change to the same account waits here for the first to finish,
  // and then goes by what that has left.
  await client.query(`SELECT 1 FROM nk_users WHERE id = $1 FOR NO KEY UPDATE`, [
    userId,
  ]);
  const { rows } = await client.query(
    `WITH next AS (
       SELECT id,
         -- A sign-up that's still waiting doesn't become a child it guards:
         -- it may have asked for a profile of its own (activateUser).
         (SELECT athlete_id FROM nk_user_athletes WHERE user_id = u.id
            AND (u.status <> 'pending' OR NOT is_guardian_link
                 OR athlete_id = u.athlete_id)
          ORDER BY (athlete_id = u.athlete_id) DESC, is_guardian_link, athlete_id
          LIMIT 1) AS athlete_id,
         (SELECT coach_id FROM nk_user_coaches WHERE user_id = u.id
          ORDER BY (coach_id = u.coach_id) DESC, coach_id
          LIMIT 1) AS coach_id,
         (SELECT referee_id FROM nk_user_referees WHERE user_id = u.id
          ORDER BY (referee_id = u.referee_id) DESC, referee_id
          LIMIT 1) AS referee_id
       FROM nk_users u WHERE id = $1
     )
     UPDATE nk_users u SET
       athlete_id = next.athlete_id,
       coach_id = next.coach_id,
       referee_id = next.referee_id,
       role = CASE
         -- From before is_admin. Doesn't stand for a profile.
         WHEN u.role = 'admin' THEN u.role
         -- Not changed for want of a profile that was never there: an admin
         -- can hand out a role without one.
         WHEN u.role = 'athlete' AND (next.athlete_id IS NOT NULL OR u.athlete_id IS NULL)
           THEN u.role
         WHEN u.role = 'coach' AND (next.coach_id IS NOT NULL OR u.coach_id IS NULL)
           THEN u.role
         WHEN u.role = 'referee' AND (next.referee_id IS NOT NULL OR u.referee_id IS NULL)
           THEN u.role
         -- No role stays no role where it's there for a reason: an admin
         -- sees everything that way, a sign-up gets its role on approval
         -- (activateUser), and with a profile in place it was taken away.
         WHEN u.role IS NULL AND (
           u.is_admin OR u.status = 'pending' OR
           COALESCE(u.athlete_id, u.coach_id, u.referee_id) IS NOT NULL
         ) THEN NULL
         WHEN next.coach_id IS NOT NULL THEN 'coach'
         WHEN next.athlete_id IS NOT NULL THEN 'athlete'
         WHEN next.referee_id IS NOT NULL THEN 'referee'
         -- An admin wouldn't get the role back with the next profile (see
         -- above), so taking a wrong one off must not cost it.
         WHEN u.is_admin AND u.role <> 'athlete' THEN u.role
       END,
       updated_at = NOW()
     FROM next WHERE u.id = next.id
     RETURNING u.role, u.athlete_id, u.coach_id, u.referee_id`,
    [userId]
  );
  return rows[0];
}

module.exports = { settleActiveProfile };
