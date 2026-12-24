const { Router } = require("express");
const crypto = require("crypto");
const pool = require("../db/pool");
const transaction = require("../db/transaction");
const authorize = require("../middleware/authorize");
const asyncHandler = require("../utils/asyncHandler");
const { canManageProfileInvite } = require("../utils/permissions");
const {
  getInvite,
  createInvite,
  deleteInvite,
  deleteProfile,
} = require("../utils/profileInvites");
const { settleActiveProfile } = require("../utils/activeProfile");

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FIELDS = `id, first_name, last_name, date_of_birth, email, phone,
                emergency_name, emergency_phone, grade_id, join_date, photo_url,
                medical_notes, is_active, created_at`;

router.use(authorize());

router.get(
  "/",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { q } = req.query;
    const { rows } = q
      ? await pool.query(
          // Matches first_name/last_name individually AND the two
          // concatenated together, so a full-name query like "Nada
          // Wegrzyn" finds someone whose name is split across both
          // fields, not just a query matching one field alone.
          `SELECT ${FIELDS} FROM nk_athletes
           WHERE first_name ILIKE $1
              OR last_name ILIKE $1
              OR (first_name || ' ' || last_name) ILIKE $1
           ORDER BY last_name, first_name`,
          [`%${q}%`]
        )
      : await pool.query(
          `SELECT ${FIELDS} FROM nk_athletes ORDER BY last_name, first_name`
        );
    res.json({ athletes: rows });
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const {
      first_name,
      last_name,
      date_of_birth,
      email,
      phone,
      emergency_name,
      emergency_phone,
      grade_id,
      join_date,
      photo_url,
      medical_notes,
      is_active,
    } = req.body ?? {};

    if (typeof first_name !== "string" || typeof last_name !== "string") {
      return res
        .status(400)
        .json({ error: { message: "first_name and last_name are required" } });
    }

    try {
      const { rows } = await pool.query(
        `INSERT INTO nk_athletes
           (first_name, last_name, date_of_birth, email, phone,
            emergency_name, emergency_phone, grade_id, join_date, photo_url, medical_notes, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, CURRENT_DATE), $10, $11, COALESCE($12, TRUE))
         RETURNING ${FIELDS}`,
        [
          first_name,
          last_name,
          date_of_birth,
          email,
          phone,
          emergency_name,
          emergency_phone,
          grade_id ?? null,
          join_date,
          photo_url,
          medical_notes,
          is_active,
        ]
      );

      res.status(201).json({ athlete: rows[0] });
    } catch (err) {
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "That grade does not exist" } });
      }
      throw err;
    }
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT ${FIELDS} FROM nk_athletes WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.json({ athlete: rows[0] });
  })
);

router.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const fields = {
      first_name: body.first_name,
      last_name: body.last_name,
      date_of_birth: body.date_of_birth,
      email: body.email,
      phone: body.phone,
      emergency_name: body.emergency_name,
      emergency_phone: body.emergency_phone,
      grade_id: body.grade_id,
      join_date: body.join_date,
      photo_url: body.photo_url,
      medical_notes: body.medical_notes,
      is_active: body.is_active,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    values.push(req.params.id);

    try {
      const { rows } = await pool.query(
        `UPDATE nk_athletes SET ${setClauses.join(", ")}, updated_at = NOW()
         WHERE id = $${values.length}
         RETURNING ${FIELDS}`,
        values
      );

      if (rows.length === 0) {
        return res.status(404).json({ error: { message: "Athlete not found" } });
      }
      res.json({ athlete: rows[0] });
    } catch (err) {
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "That grade does not exist" } });
      }
      throw err;
    }
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    if (!(await deleteProfile("athlete", req.params.id))) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.status(204).end();
  })
);

// Guardian invite link: a long random, multi-use, no-expiry string
// embedded in a shareable registration link, same "regenerate replaces"
// convention as nk_clubs.join_token - an athlete may share the same link
// with more than one guardian (e.g. both parents), so unlike the old
// single-use link_pin this stays valid until regenerated or revoked. See
// POST /auth/register's guardian_invite_token handling (fresh account)
// and POST /auth/link-guardian (an already-logged-in account) for how
// the link is consumed. Self/coach/admin, matching the old generate-pin
// permission - not the stricter club-admin-only canManageProfileInvite.
router.get(
  "/:id/guardian-invite-link",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT guardian_invite_token FROM nk_athletes WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.json({ guardian_invite_token: rows[0].guardian_invite_token });
  })
);

router.post(
  "/:id/guardian-invite-link",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const token = crypto.randomBytes(24).toString("hex");
    const { rows } = await pool.query(
      `UPDATE nk_athletes SET guardian_invite_token = $1 WHERE id = $2
       RETURNING guardian_invite_token`,
      [token, req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.json({ guardian_invite_token: rows[0].guardian_invite_token });
  })
);

router.delete(
  "/:id/guardian-invite-link",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rowCount } = await pool.query(
      `UPDATE nk_athletes SET guardian_invite_token = NULL WHERE id = $1`,
      [req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.status(204).end();
  })
);

// Invite link: lets an admin/club-admin generate a shareable registration
// link for this specific athlete record, so whoever it belongs to can
// create their own login pre-linked to it (and, optionally, pre-joined to
// a club) - see POST /auth/register's invite_token handling for how the
// link is consumed. Unlike the guardian-invite-link above (self-serve,
// any coach), this is admin/club-admin only - there's no "isSelf" bypass.
router.get(
  "/:id/invite-link",
  asyncHandler(async (req, res) => {
    const athleteId = Number(req.params.id);
    if (!(await canManageProfileInvite(req.user, "athlete", athleteId, null))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    const invite = await getInvite("athlete", athleteId);
    res.json({ invite });
  })
);

router.post(
  "/:id/invite-link",
  asyncHandler(async (req, res) => {
    const athleteId = Number(req.params.id);
    const { email, club_id } = req.body ?? {};
    if (typeof email !== "string" || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: { message: "Invalid email" } });
    }
    if (
      !(await canManageProfileInvite(
        req.user,
        "athlete",
        athleteId,
        club_id ?? null
      ))
    ) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(`SELECT id FROM nk_athletes WHERE id = $1`, [
      athleteId,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }

    try {
      const invite = await createInvite(
        "athlete",
        athleteId,
        email.toLowerCase(),
        club_id ?? null
      );
      res.json({ invite });
    } catch (err) {
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "Selected club does not exist" } });
      }
      throw err;
    }
  })
);

router.delete(
  "/:id/invite-link",
  asyncHandler(async (req, res) => {
    const athleteId = Number(req.params.id);
    if (!(await canManageProfileInvite(req.user, "athlete", athleteId, null))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    await deleteInvite("athlete", athleteId);
    res.status(204).end();
  })
);

router.get(
  "/:id/guardians",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email
       FROM nk_user_athletes ua
       JOIN nk_users u ON u.id = ua.user_id
       WHERE ua.athlete_id = $1 AND ua.is_guardian_link = true
       ORDER BY u.last_name, u.first_name`,
      [req.params.id]
    );
    res.json({ guardians: rows });
  })
);

// Athlete-initiated unlink. The is_guardian_link guard means this can
// only ever remove a guardian's access, never the athlete's own primary
// nk_user_athletes row - even if userId happened to be the athlete's own
// account.
router.delete(
  "/:id/guardians/:userId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const removed = await transaction(async (client) => {
      const { rowCount } = await client.query(
        `DELETE FROM nk_user_athletes
         WHERE athlete_id = $1 AND user_id = $2 AND is_guardian_link = true`,
        [req.params.id, req.params.userId]
      );
      if (rowCount === 0) return false;
      await settleActiveProfile(client, req.params.userId);
      // They still have the link that let them in.
      await client.query(
        `UPDATE nk_athletes SET guardian_invite_token = NULL WHERE id = $1`,
        [req.params.id]
      );
      return true;
    });
    if (!removed) {
      return res.status(404).json({ error: { message: "Link not found" } });
    }
    res.status(204).end();
  })
);

router.get(
  "/:id/styles",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT style_id FROM nk_athlete_styles WHERE athlete_id = $1 ORDER BY style_id`,
      [req.params.id]
    );
    res.json({ styleIds: rows.map((r) => r.style_id) });
  })
);

router.put(
  "/:id/styles",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { styleIds } = req.body ?? {};
    if (!Array.isArray(styleIds)) {
      return res
        .status(400)
        .json({ error: { message: "styleIds must be an array" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `DELETE FROM nk_athlete_styles WHERE athlete_id = $1`,
        [req.params.id]
      );
      for (const styleId of styleIds) {
        await client.query(
          `INSERT INTO nk_athlete_styles (athlete_id, style_id) VALUES ($1, $2)`,
          [req.params.id, styleId]
        );
      }
      await client.query("COMMIT");
      res.json({ styleIds });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "One or more style IDs do not exist" } });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

const GRADING_FIELDS = `id, athlete_id, grade_id, event_id, recorded_by_coach_id,
                        graded_at, grading_body, examiner, passed, next_grade_due, created_at`;

// A coach recording a grading result against an athlete - the history of
// every grading attempt (pass or fail), not just their current grade.
router.get(
  "/:id/gradings",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT ${GRADING_FIELDS} FROM nk_grades
       WHERE athlete_id = $1
       ORDER BY graded_at DESC, created_at DESC`,
      [req.params.id]
    );
    res.json({ gradings: rows });
  })
);

router.post(
  "/:id/gradings",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const {
      grade_id,
      event_id,
      graded_at,
      grading_body,
      examiner,
      passed,
      next_grade_due,
    } = req.body ?? {};

    if (!Number.isInteger(grade_id)) {
      return res.status(400).json({ error: { message: "grade_id is required" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO nk_grades
           (athlete_id, grade_id, event_id, recorded_by_coach_id, graded_at,
            grading_body, examiner, passed, next_grade_due)
         VALUES ($1, $2, $3, $4, COALESCE($5, CURRENT_DATE), $6, $7, COALESCE($8, TRUE), $9)
         RETURNING ${GRADING_FIELDS}`,
        [
          req.params.id,
          grade_id,
          event_id ?? null,
          req.user.coach_id ?? null,
          graded_at,
          grading_body,
          examiner,
          passed,
          next_grade_due,
        ]
      );
      const grading = rows[0];

      if (grading.passed) {
        await client.query(
          `UPDATE nk_athletes SET grade_id = $1, updated_at = NOW() WHERE id = $2`,
          [grade_id, req.params.id]
        );
      }

      await client.query("COMMIT");
      res.status(201).json({ grading });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res.status(400).json({
          error: { message: "The athlete, grade, or event does not exist" },
        });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.delete(
  "/:id/gradings/:gradingId",
  asyncHandler(async (req, res) => {
    if (!req.user.is_admin && req.user.role !== "coach") {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_grades WHERE id = $1 AND athlete_id = $2`,
      [req.params.gradingId, req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Grading not found" } });
    }
    res.status(204).end();
  })
);

const RESULT_FIELDS = `id, athlete_id, event_id, event_item_id, competition_name,
                        competition_date, location, rounds_completed, final_position,
                        notes, recorded_by_user_id, created_at, updated_at`;

// Competition results - unlike gradings, an athlete may record their own
// (it's their own performance they're reporting, not something only a
// coach can certify), so POST/PATCH/DELETE all use the same isSelf
// pattern as GET rather than being coach/admin only.
router.get(
  "/:id/competition-results",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT ${RESULT_FIELDS} FROM nk_competition_results
       WHERE athlete_id = $1
       ORDER BY competition_date DESC, created_at DESC`,
      [req.params.id]
    );
    res.json({ results: rows });
  })
);

router.post(
  "/:id/competition-results",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const {
      competition_name,
      competition_date,
      location,
      rounds_completed,
      final_position,
      notes,
      event_id,
      event_item_id,
    } = req.body ?? {};

    if (typeof competition_name !== "string" || !competition_name.trim()) {
      return res
        .status(400)
        .json({ error: { message: "competition_name is required" } });
    }
    if (!competition_date) {
      return res
        .status(400)
        .json({ error: { message: "competition_date is required" } });
    }

    try {
      const { rows } = await pool.query(
        `INSERT INTO nk_competition_results
           (athlete_id, event_id, event_item_id, competition_name, competition_date,
            location, rounds_completed, final_position, notes, recorded_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING ${RESULT_FIELDS}`,
        [
          req.params.id,
          event_id ?? null,
          event_item_id ?? null,
          competition_name,
          competition_date,
          location ?? null,
          rounds_completed ?? null,
          final_position ?? null,
          notes ?? null,
          req.user.id,
        ]
      );
      res.status(201).json({ result: rows[0] });
    } catch (err) {
      if (err.code === "23503") {
        return res.status(400).json({
          error: { message: "The athlete, event, or event item does not exist" },
        });
      }
      throw err;
    }
  })
);

router.patch(
  "/:id/competition-results/:resultId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const fields = {
      competition_name: body.competition_name,
      competition_date: body.competition_date,
      location: body.location,
      rounds_completed: body.rounds_completed,
      final_position: body.final_position,
      notes: body.notes,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    values.push(req.params.resultId, req.params.id);

    const { rows } = await pool.query(
      `UPDATE nk_competition_results SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length - 1} AND athlete_id = $${values.length}
       RETURNING ${RESULT_FIELDS}`,
      values
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Result not found" } });
    }
    res.json({ result: rows[0] });
  })
);

router.delete(
  "/:id/competition-results/:resultId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && req.user.role !== "coach" && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_competition_results WHERE id = $1 AND athlete_id = $2`,
      [req.params.resultId, req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Result not found" } });
    }
    res.status(204).end();
  })
);

// Athlete social profile - bio + a self-controlled public/private toggle
// (no coach/admin approval step) and a Facebook-style post feed. Coach
// can always view (same trust level as the full athlete record they can
// already see); a non-coach/non-admin/non-self viewer only sees it when
// the athlete has opted into is_public_profile.
async function loadSocialProfile(athleteId) {
  const { rows } = await pool.query(
    `SELECT a.id, a.first_name, a.last_name, a.photo_url, a.bio, a.is_public_profile,
            gl.name AS grade_name, gl.belt_color
     FROM nk_athletes a
     LEFT JOIN nk_grade_levels gl ON gl.id = a.grade_id
     WHERE a.id = $1`,
    [athleteId]
  );
  return rows[0] ?? null;
}

function canViewSocialProfile(req, athlete) {
  const isSelf =
    req.user.role === "athlete" && req.user.athlete_id === athlete.id;
  return (
    req.user.is_admin ||
    req.user.role === "coach" ||
    isSelf ||
    athlete.is_public_profile
  );
}

router.get(
  "/:id/social-profile",
  asyncHandler(async (req, res) => {
    const athlete = await loadSocialProfile(Number(req.params.id));
    if (!athlete) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    if (!canViewSocialProfile(req, athlete)) {
      return res
        .status(403)
        .json({ error: { message: "This profile is private" } });
    }
    res.json({ athlete });
  })
);

router.patch(
  "/:id/social-profile",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const fields = {
      bio: body.bio,
      is_public_profile: body.is_public_profile,
      photo_url: body.photo_url,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    values.push(req.params.id);

    const { rows } = await pool.query(
      `UPDATE nk_athletes SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING id, bio, is_public_profile, photo_url`,
      values
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    res.json({ athlete: rows[0] });
  })
);

const POST_JOIN_SQL = `
  SELECT p.id, p.athlete_id, p.title, p.body, p.image_url, p.voice_note_url, p.share_kind, p.created_at,
         p.share_event_id, e.title AS share_event_title, e.start_date AS share_event_date,
         ei.title AS share_item_title, ei.item_date AS share_item_date,
         gl.name AS share_grade_name, gl.belt_color AS share_grade_color,
         g.graded_at AS share_graded_at, g.passed AS share_passed,
         cr.competition_name AS share_competition_name,
         cr.competition_date AS share_competition_date,
         cr.final_position AS share_final_position,
         cr.rounds_completed AS share_rounds_completed,
         p.share_kata_id, k.name AS share_kata_name, k.style AS share_kata_style,
         k.wkf_number AS share_kata_wkf_number
  FROM nk_athlete_posts p
  LEFT JOIN nk_events e ON e.id = p.share_event_id
  LEFT JOIN nk_event_items ei ON ei.id = p.share_event_item_id
  LEFT JOIN nk_grades g ON g.id = p.share_grading_id
  LEFT JOIN nk_grade_levels gl ON gl.id = g.grade_id
  LEFT JOIN nk_competition_results cr ON cr.id = p.share_competition_result_id
  LEFT JOIN nk_katas k ON k.id = p.share_kata_id
`;

// A post is either a plain freeform note (body/image_url only) or a share
// of something from the athlete's own schedule/history - share_kind says
// which of the five nullable share_* columns to read, resolved via JOIN at
// read time (rather than duplicating the shared record's fields) so an
// edit to the underlying grading/result stays reflected in the feed.
// ?kata_id= narrows to posts logged against one kata - used by the Kata
// tracker page, which shows one kata's performance history at a time.
router.get(
  "/:id/posts",
  asyncHandler(async (req, res) => {
    const athlete = await loadSocialProfile(Number(req.params.id));
    if (!athlete) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    if (!canViewSocialProfile(req, athlete)) {
      return res
        .status(403)
        .json({ error: { message: "This profile is private" } });
    }

    const kataId = req.query.kata_id ? Number(req.query.kata_id) : null;
    const { rows } = await pool.query(
      `${POST_JOIN_SQL} WHERE p.athlete_id = $1 AND ($2::int IS NULL OR p.share_kata_id = $2)
       ORDER BY p.created_at DESC`,
      [req.params.id, kataId]
    );
    res.json({ posts: rows });
  })
);

const SHARE_OWNERSHIP_QUERIES = {
  event: `SELECT 1 FROM nk_event_athletes WHERE event_id = $1 AND athlete_id = $2`,
  event_item: `SELECT 1 FROM nk_event_items ei
               JOIN nk_event_athletes ea ON ea.event_id = ei.event_id
               WHERE ei.id = $1 AND ea.athlete_id = $2`,
  grading: `SELECT 1 FROM nk_grades WHERE id = $1 AND athlete_id = $2`,
  competition_result: `SELECT 1 FROM nk_competition_results WHERE id = $1 AND athlete_id = $2`,
};

// A kata isn't owned by an athlete the way an event/grading/result is
// (it's the shared nk_katas catalog, editable by anyone - see katas.js) -
// so sharing one only needs to confirm the id exists, not a per-athlete
// ownership check. Kept separate from SHARE_OWNERSHIP_QUERIES since that
// map's queries all take the same (share_id, athlete_id) shape and this
// one doesn't need the second parameter.
const KATA_EXISTS_QUERY = `SELECT 1 FROM nk_katas WHERE id = $1`;

// Posting as an athlete is self-only (even coach/admin can't post in
// someone else's voice) - it's their own facebook-style feed, not a
// record a third party certifies the way a grading or club membership is.
router.post(
  "/:id/posts",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { title, body, image_url, voice_note_url, share_kind, share_id } = req.body ?? {};
    if (!title?.trim() && !body?.trim() && !image_url && !voice_note_url && !share_kind) {
      return res.status(400).json({
        error: {
          message: "Post must have a title, text, an image, a voice note, or a shared item",
        },
      });
    }

    const shareColumns = {
      share_event_id: null,
      share_event_item_id: null,
      share_grading_id: null,
      share_competition_result_id: null,
      share_kata_id: null,
    };

    if (share_kind) {
      if (!Number.isInteger(share_id)) {
        return res
          .status(400)
          .json({ error: { message: "share_id is required when sharing" } });
      }
      if (share_kind === "kata") {
        const { rows: kataRows } = await pool.query(KATA_EXISTS_QUERY, [share_id]);
        if (kataRows.length === 0) {
          return res.status(400).json({ error: { message: "Kata not found" } });
        }
      } else {
        const ownershipQuery = SHARE_OWNERSHIP_QUERIES[share_kind];
        if (!ownershipQuery) {
          return res.status(400).json({ error: { message: "Invalid share_kind" } });
        }
        const { rows: ownRows } = await pool.query(ownershipQuery, [
          share_id,
          req.params.id,
        ]);
        if (ownRows.length === 0) {
          return res
            .status(400)
            .json({ error: { message: "You can only share your own items" } });
        }
      }
      shareColumns[`share_${share_kind}_id`] = share_id;
    }

    const { rows } = await pool.query(
      `INSERT INTO nk_athlete_posts
         (athlete_id, title, body, image_url, voice_note_url, share_kind, share_event_id,
          share_event_item_id, share_grading_id, share_competition_result_id,
          share_kata_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        req.params.id,
        title?.trim() || null,
        body?.trim() || null,
        image_url || null,
        voice_note_url || null,
        share_kind || null,
        shareColumns.share_event_id,
        shareColumns.share_event_item_id,
        shareColumns.share_grading_id,
        shareColumns.share_competition_result_id,
        shareColumns.share_kata_id,
      ]
    );

    const { rows: hydrated } = await pool.query(
      `${POST_JOIN_SQL} WHERE p.id = $1`,
      [rows[0].id]
    );
    res.status(201).json({ post: hydrated[0] });
  })
);

// Editing a post is self-only, same as creating one - it's the athlete's
// own voice, not something a coach/admin should be able to rewrite. Only
// title/body/image_url/voice_note_url can be changed; the share_* link
// (if any) is fixed
// at creation time.
router.patch(
  "/:id/posts/:postId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const reqBody = req.body ?? {};
    const fields = {
      title: reqBody.title,
      body: reqBody.body,
      image_url: reqBody.image_url,
      voice_note_url: reqBody.voice_note_url,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in reqBody) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }
    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }
    values.push(req.params.postId, req.params.id);

    const { rows } = await pool.query(
      `UPDATE nk_athlete_posts SET ${setClauses.join(", ")}
       WHERE id = $${values.length - 1} AND athlete_id = $${values.length}
       RETURNING id`,
      values
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Post not found" } });
    }

    const { rows: hydrated } = await pool.query(
      `${POST_JOIN_SQL} WHERE p.id = $1`,
      [rows[0].id]
    );
    res.json({ post: hydrated[0] });
  })
);

router.delete(
  "/:id/posts/:postId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!req.user.is_admin && !isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_athlete_posts WHERE id = $1 AND athlete_id = $2`,
      [req.params.postId, req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Post not found" } });
    }
    res.status(204).end();
  })
);

// Feeds the "share from schedule" picker in the post composer - every
// event/item the athlete's assigned to plus their own gradings and
// competition results, self-only like the composer itself.
router.get(
  "/:id/shareable",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const [events, items, gradings, results] = await Promise.all([
      pool.query(
        `SELECT e.id, e.title, e.start_date FROM nk_events e
         JOIN nk_event_athletes ea ON ea.event_id = e.id
         WHERE ea.athlete_id = $1 ORDER BY e.start_date DESC LIMIT 25`,
        [req.params.id]
      ),
      pool.query(
        `SELECT ei.id, ei.title, ei.item_date FROM nk_event_items ei
         JOIN nk_event_athletes ea ON ea.event_id = ei.event_id
         WHERE ea.athlete_id = $1 ORDER BY ei.item_date DESC LIMIT 25`,
        [req.params.id]
      ),
      pool.query(
        `SELECT g.id, g.graded_at, gl.name AS grade_name FROM nk_grades g
         JOIN nk_grade_levels gl ON gl.id = g.grade_id
         WHERE g.athlete_id = $1 ORDER BY g.graded_at DESC LIMIT 25`,
        [req.params.id]
      ),
      pool.query(
        `SELECT id, competition_name, competition_date FROM nk_competition_results
         WHERE athlete_id = $1 ORDER BY competition_date DESC LIMIT 25`,
        [req.params.id]
      ),
    ]);
    res.json({
      events: events.rows,
      items: items.rows,
      gradings: gradings.rows,
      competitionResults: results.rows,
    });
  })
);

// Feeds the Kata tracker page's "From your calendar" section: every
// event/itinerary item flagged kata_performance and tagged with this
// specific kata_id that the athlete is assigned to (see Schedule.tsx's
// kata_performance event/item type). Read-only, same visibility as the
// rest of the social profile (self/coach/admin always, others only if
// the profile is public) since this is just surfacing schedule history,
// not a share the athlete has explicitly opted into like nk_athlete_posts.
router.get(
  "/:id/kata-log",
  asyncHandler(async (req, res) => {
    const athlete = await loadSocialProfile(Number(req.params.id));
    if (!athlete) {
      return res.status(404).json({ error: { message: "Athlete not found" } });
    }
    if (!canViewSocialProfile(req, athlete)) {
      return res
        .status(403)
        .json({ error: { message: "This profile is private" } });
    }

    const kataId = Number(req.query.kata_id);
    if (!Number.isInteger(kataId)) {
      return res.status(400).json({ error: { message: "kata_id is required" } });
    }

    const [events, items] = await Promise.all([
      pool.query(
        `SELECT e.id, e.title, e.start_date, e.notes FROM nk_events e
         JOIN nk_event_athletes ea ON ea.event_id = e.id
         WHERE ea.athlete_id = $1 AND e.kata_id = $2
         ORDER BY e.start_date DESC`,
        [req.params.id, kataId]
      ),
      pool.query(
        `SELECT ei.id, ei.event_id, ei.title, ei.item_date, ei.notes FROM nk_event_items ei
         JOIN nk_event_athletes ea ON ea.event_id = ei.event_id
         WHERE ea.athlete_id = $1 AND ei.kata_id = $2
         ORDER BY ei.item_date DESC`,
        [req.params.id, kataId]
      ),
    ]);
    res.json({ events: events.rows, items: items.rows });
  })
);

// Which katas this athlete has chosen to track on the Kata tracker page
// (app/src/pages/KataTracker.tsx) - the page no longer opens onto the
// full nk_katas catalog, only this personal subset, picked via a
// "Track katas" search+add drawer. Self-only throughout, like the
// composer/shareable endpoints above: this is the athlete's own list,
// not part of the (optionally public) social profile, so no
// canViewSocialProfile gate here.
router.get(
  "/:id/tracked-katas",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT k.id, k.name, k.style, k.wkf_number
       FROM nk_athlete_tracked_katas atk
       JOIN nk_katas k ON k.id = atk.kata_id
       WHERE atk.athlete_id = $1
       ORDER BY k.style NULLS LAST, k.wkf_number NULLS LAST, k.name`,
      [req.params.id]
    );
    res.json({ katas: rows });
  })
);

router.post(
  "/:id/tracked-katas",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const kataId = Number(req.body?.kata_id);
    if (!Number.isInteger(kataId)) {
      return res.status(400).json({ error: { message: "kata_id is required" } });
    }

    const { rows: kataRows } = await pool.query(
      `SELECT id, name, style, wkf_number FROM nk_katas WHERE id = $1`,
      [kataId]
    );
    if (kataRows.length === 0) {
      return res.status(404).json({ error: { message: "Kata not found" } });
    }

    await pool.query(
      `INSERT INTO nk_athlete_tracked_katas (athlete_id, kata_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.params.id, kataId]
    );
    res.status(201).json({ kata: kataRows[0] });
  })
);

router.delete(
  "/:id/tracked-katas/:kataId",
  asyncHandler(async (req, res) => {
    const isSelf =
      req.user.role === "athlete" &&
      req.user.athlete_id === Number(req.params.id);
    if (!isSelf) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    await pool.query(
      `DELETE FROM nk_athlete_tracked_katas WHERE athlete_id = $1 AND kata_id = $2`,
      [req.params.id, req.params.kataId]
    );
    res.status(204).end();
  })
);

module.exports = router;
