// Saves a whole list of members at once: who is in a club, a squad or a
// group, or which profiles belong to an account. Only the differences are
// written. Deleting everyone and inserting the list again would wipe what
// else a row says: nk_coach_clubs.is_admin, nk_user_athletes.is_guardian_link.
// Returns the rows of those who are no longer on it.
//
// `table`, `owner` and `member` are fixed names supplied by the caller,
// never request input, so building SQL from them is safe.
async function saveMembers(client, { table, owner, member }, ownerId, memberIds) {
  const { rows: removed } = await client.query(
    `DELETE FROM ${table} WHERE ${owner} = $1 AND ${member} <> ALL($2::int[])
     RETURNING *`,
    [ownerId, memberIds]
  );
  await client.query(
    `INSERT INTO ${table} (${owner}, ${member})
     SELECT $1, id FROM unnest($2::int[]) AS id
     ON CONFLICT DO NOTHING`,
    [ownerId, memberIds]
  );
  return removed;
}

module.exports = { saveMembers };
