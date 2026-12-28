// Training Programmes: a weekly pattern of training sessions (weekday +
// training module) repeated over duration_weeks. Starting one, for yourself or
// as a coach for a whole group, puts every session of it on the schedule: one
// event for all of them together, like any other class. The events are a series
// (nk_events.recurrence_id), and each athlete's enrollment has the same id.
const crypto = require("node:crypto");
const { Router } = require("express");
const pool = require("../db/pool");
const authorize = require("../middleware/authorize");
const asyncHandler = require("../utils/asyncHandler");
const { resolveAthleteIds, isEnrollmentManager } = require("../utils/permissions");
const googleCalendar = require("../utils/googleCalendar");
const { sessionsToCopy } = require("../utils/moduleItems");
const eventsRouter = require("./events");

const {
  copyModuleItemsToEventItems,
  syncToGoogleCalendar,
  takeOffGoogleCalendar,
  resolveEventClubId,
  EVENT_FIELDS,
} = eventsRouter;

const router = Router();

// A season at 2-3x/week, generously - each unit here is a full multi-item
// event (not a bare occurrence like the unrelated MAX_REPEAT_OCCURRENCES
// in events.js), so this stays deliberately lower.
const MAX_PROGRAM_ENROLLMENT_EVENTS = 40;

const PROGRAM_QUERY = `
  SELECT p.id, p.title, p.explanation, p.type_id, tmt.name AS type_name,
    p.icon, p.duration_weeks, p.archived, p.created_at, p.updated_at,
    COALESCE(
      json_agg(json_build_object(
        'id', s.id, 'weekday', s.weekday, 'position', s.position,
        'training_module_id', s.training_module_id,
        'module_title', tm.title, 'module_icon', tm.icon
      ) ORDER BY s.weekday, s.position) FILTER (WHERE s.id IS NOT NULL),
      '[]'
    ) AS sessions
  FROM nk_training_programs p
  LEFT JOIN nk_training_module_types tmt ON tmt.id = p.type_id
  LEFT JOIN nk_training_program_sessions s ON s.program_id = p.id
  LEFT JOIN nk_training_modules tm ON tm.id = s.training_module_id
  GROUP BY p.id, tmt.name
`;

function validIcon(icon) {
  return icon == null || (typeof icon === "string" && icon.length <= 8);
}

function validDurationWeeks(weeks) {
  return Number.isInteger(weeks) && weeks >= 1 && weeks <= 52;
}

router.use(authorize());

// Replaces a programme's whole weekly template. Sessions are grouped by
// weekday in request order to assign `position`, so multiple
// sessions on one weekday (an AM/PM double, etc.) stay ordered.
async function insertSessions(client, programId, sessions) {
  if (!Array.isArray(sessions)) return;
  await client.query(`DELETE FROM nk_training_program_sessions WHERE program_id = $1`, [
    programId,
  ]);

  const positionByWeekday = new Map();
  for (const s of sessions) {
    const weekday = Number(s?.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw { status: 400, message: "Each session needs a weekday between 0 and 6" };
    }
    if (!s?.training_module_id) {
      throw { status: 400, message: "Each session needs a training_module_id" };
    }
    const position = positionByWeekday.get(weekday) ?? 0;
    positionByWeekday.set(weekday, position + 1);
    await client.query(
      `INSERT INTO nk_training_program_sessions (program_id, weekday, training_module_id, position)
       VALUES ($1, $2, $3, $4)`,
      [programId, weekday, s.training_module_id, position]
    );
  }
}

// The day's sessions in this order, instead of what it had. The app does the
// same for a programme that isn't saved yet (setDay, TrainingProgrammes.tsx).
async function replaceDay(client, programId, weekday, moduleIds) {
  await client.query(
    `DELETE FROM nk_training_program_sessions WHERE program_id = $1 AND weekday = $2`,
    [programId, weekday]
  );
  await client.query(
    `INSERT INTO nk_training_program_sessions (program_id, weekday, training_module_id, position)
     SELECT $1, $2, id, n - 1 FROM unnest($3::int[]) WITH ORDINALITY AS day (id, n)`,
    [programId, weekday, moduleIds]
  );
}

// Every date of a programme that starts on this day, in the order they come.
// programmeDates in app/src/utils/programmes.ts counts them the same way.
function sessionDates(startDateStr, weeks, sessions) {
  const dates = [];
  for (let week = 0; week < weeks; week++) {
    for (const session of sessions) {
      dates.push({
        date: occurrenceDate(startDateStr, session.weekday, week),
        training_module_id: session.training_module_id,
      });
    }
  }
  return dates.sort((a, b) => a.date.localeCompare(b.date));
}

// First date >= startDateStr matching `weekday`, then + weekOffset weeks.
function occurrenceDate(startDateStr, weekday, weekOffset) {
  const start = new Date(`${startDateStr}T00:00:00Z`);
  const daysUntil = (weekday - start.getUTCDay() + 7) % 7;
  const d = new Date(start);
  d.setUTCDate(d.getUTCDate() + daysUntil + weekOffset * 7);
  return d.toISOString().slice(0, 10);
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`${PROGRAM_QUERY} ORDER BY p.title`);
    res.json({ programs: rows });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`${PROGRAM_QUERY} HAVING p.id = $1`, [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Training programme not found" } });
    }
    res.json({ program: rows[0] });
  })
);

router.post(
  "/",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const { title, explanation, type_id, icon, duration_weeks, sessions } = req.body ?? {};

    if (typeof title !== "string" || title.trim().length === 0) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if (!validIcon(icon)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }
    const weeks = Number(duration_weeks);
    if (!validDurationWeeks(weeks)) {
      return res
        .status(400)
        .json({ error: { message: "duration_weeks must be a whole number between 1 and 52" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO nk_training_programs (title, explanation, type_id, icon, duration_weeks)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [title, explanation ?? null, type_id ?? null, icon || null, weeks]
      );
      const programId = rows[0].id;
      await insertSessions(client, programId, sessions);
      await client.query("COMMIT");

      const { rows: full } = await client.query(`${PROGRAM_QUERY} HAVING p.id = $1`, [
        programId,
      ]);
      res.status(201).json({ program: full[0] });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.status) {
        return res.status(err.status).json({ error: { message: err.message } });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.patch(
  "/:id",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const { title, explanation, type_id, icon, duration_weeks, archived, sessions } = body;

    if ("title" in body && (typeof title !== "string" || !title.trim())) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if ("icon" in body && !validIcon(icon)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }
    if ("duration_weeks" in body && !validDurationWeeks(Number(duration_weeks))) {
      return res
        .status(400)
        .json({ error: { message: "duration_weeks must be a whole number between 1 and 52" } });
    }

    const fields = { title, explanation, type_id, icon, duration_weeks, archived };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(key === "icon" && value === "" ? null : value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      if (setClauses.length > 0) {
        values.push(req.params.id);
        const { rowCount } = await client.query(
          `UPDATE nk_training_programs SET ${setClauses.join(", ")}, updated_at = NOW()
           WHERE id = $${values.length}`,
          values
        );
        if (rowCount === 0) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: { message: "Training programme not found" } });
        }
      }

      if ("sessions" in body) {
        await insertSessions(client, req.params.id, sessions);
      }

      await client.query("COMMIT");

      const { rows: full } = await pool.query(`${PROGRAM_QUERY} HAVING p.id = $1`, [
        req.params.id,
      ]);
      if (full.length === 0) {
        return res.status(404).json({ error: { message: "Training programme not found" } });
      }
      res.json({ program: full[0] });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.status) {
        return res.status(err.status).json({ error: { message: err.message } });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

// The sessions of one weekday. Each day is saved on its own, so that two
// changes at the same time don't undo each other.
router.put(
  "/:id/days/:weekday",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const weekday = Number(req.params.weekday);
    const moduleIds = req.body?.training_module_ids;
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return res.status(400).json({ error: { message: "weekday must be between 0 and 6" } });
    }
    if (!Array.isArray(moduleIds) || !moduleIds.every(Number.isInteger)) {
      return res
        .status(400)
        .json({ error: { message: "training_module_ids must be a list of ids" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rowCount } = await client.query(
        `UPDATE nk_training_programs SET updated_at = NOW() WHERE id = $1`,
        [req.params.id]
      );
      if (rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: { message: "Training programme not found" } });
      }
      await replaceDay(client, req.params.id, weekday, moduleIds);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "That training session isn't there any more" } });
      }
      throw err;
    } finally {
      client.release();
    }

    const { rows } = await pool.query(`${PROGRAM_QUERY} HAVING p.id = $1`, [req.params.id]);
    res.json({ program: rows[0] });
  })
);

router.delete(
  "/:id",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(`DELETE FROM nk_training_programs WHERE id = $1`, [
      req.params.id,
    ]);
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Training programme not found" } });
    }
    res.status(204).end();
  })
);

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Puts a programme on the schedule of one or more athletes. Who that can be is
// up to resolveAthleteIds, as it is for POST /events.
router.post(
  "/:id/enroll",
  asyncHandler(async (req, res) => {
    const { start_date, start_time, end_time, venue_id, location, athlete_ids } =
      req.body ?? {};
    if (!start_date || !/^\d{4}-\d{2}-\d{2}$/.test(start_date)) {
      return res
        .status(400)
        .json({ error: { message: "start_date (YYYY-MM-DD) is required" } });
    }
    if ([start_time, end_time].some((time) => time != null && !TIME_RE.test(time))) {
      return res.status(400).json({ error: { message: "Times must look like 18:00" } });
    }
    if (end_time != null && (start_time == null || end_time < start_time)) {
      return res.status(400).json({ error: { message: "It ends before it starts" } });
    }

    let athleteIds;
    try {
      athleteIds = [...new Set(await resolveAthleteIds(req.user, athlete_ids))];
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: { message: err.message } });
      }
      throw err;
    }

    const { rows: programRows } = await pool.query(
      `SELECT id, duration_weeks FROM nk_training_programs WHERE id = $1`,
      [req.params.id]
    );
    if (programRows.length === 0) {
      return res.status(404).json({ error: { message: "Training programme not found" } });
    }
    const program = programRows[0];

    const { rows: sessions } = await pool.query(
      `SELECT weekday, training_module_id FROM nk_training_program_sessions
       WHERE program_id = $1 ORDER BY weekday, position`,
      [req.params.id]
    );
    if (sessions.length === 0) {
      return res
        .status(400)
        .json({ error: { message: "This training programme has no sessions yet" } });
    }

    const dates = sessionDates(start_date, program.duration_weeks, sessions);
    if (dates.length > MAX_PROGRAM_ENROLLMENT_EVENTS) {
      return res.status(400).json({
        error: {
          message: `That would add ${dates.length} sessions. The most at once is ${MAX_PROGRAM_ENROLLMENT_EVENTS}.`,
        },
      });
    }

    const moduleIds = [...new Set(sessions.map((s) => s.training_module_id).filter(Boolean))];
    const clubId = await resolveEventClubId(req.user, undefined, athleteIds);
    const seriesId = crypto.randomUUID();
    const events = [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const moduleInfoById = await sessionsToCopy(client, moduleIds);
      const { rows: enrollments } = await client.query(
        `INSERT INTO nk_training_program_enrollments
           (training_program_id, athlete_id, created_by_user_id, start_date, recurrence_id)
         SELECT $1, athlete_id, $3, $4, $5 FROM unnest($2::int[]) AS athlete_id
         RETURNING id`,
        [program.id, athleteIds, req.user.id, start_date, seriesId]
      );
      // Of one athlete only, they go when the athlete or the enrollment does.
      const ownerId = enrollments.length === 1 ? enrollments[0].id : null;

      for (const [index, { date, training_module_id }] of dates.entries()) {
        const moduleInfo = moduleInfoById.get(training_module_id);
        const { rows } = await client.query(
          `INSERT INTO nk_events
             (title, event_type, club_id, start_date, end_date, start_time, end_time,
              venue_id, location, training_module_id, recurrence_id,
              program_enrollment_id, sequence_index)
           VALUES ($1, 'training', $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING ${EVENT_FIELDS}`,
          [
            moduleInfo?.title || "Training",
            clubId,
            date,
            start_time ?? null,
            end_time ?? null,
            venue_id ?? null,
            location || null,
            training_module_id,
            seriesId,
            ownerId,
            index,
          ]
        );
        await client.query(
          `INSERT INTO nk_event_athletes (event_id, athlete_id)
           SELECT $1, unnest($2::int[])`,
          [rows[0].id, athleteIds]
        );
        if (moduleInfo) {
          await copyModuleItemsToEventItems(
            client,
            rows[0].id,
            moduleInfo.items,
            date,
            start_time
          );
        }
        events.push({ ...rows[0], athlete_ids: athleteIds });
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res.status(400).json({
          error: { message: "One or more of the athletes, or the place, do not exist" },
        });
      }
      throw err;
    } finally {
      client.release();
    }

    for (const event of events) {
      syncToGoogleCalendar(() => googleCalendar.syncEventToConnectedUsers(event, athleteIds));
    }
    res.status(201).json({
      athlete_count: athleteIds.length,
      event_count: events.length,
      events,
    });
  })
);

// The events (ev) of an enrollment (e): made for this athlete alone, or for a
// group that they are still in.
const OWN_EVENTS = `
  nk_training_program_enrollments e
  JOIN nk_events ev ON ev.program_enrollment_id = e.id
    OR (ev.recurrence_id = e.recurrence_id AND EXISTS (
      SELECT 1 FROM nk_event_athletes
      WHERE event_id = ev.id AND athlete_id = e.athlete_id
    ))`;

// One athlete's active enrollments (their own, or one a manager - coach/
// admin - is allowed to see), each with its events so the UI can offer a
// real one to move the rest from. One of which nothing is left on the
// schedule isn't active any more.
router.get(
  "/enrollments/:athleteId",
  asyncHandler(async (req, res) => {
    const athleteId = Number(req.params.athleteId);
    if (!(await isEnrollmentManager(req.user, { athlete_id: athleteId }))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows: enrollments } = await pool.query(
      `SELECT e.id, e.training_program_id, e.athlete_id, e.start_date, e.created_at,
              p.title AS program_title, own.events
       FROM (
         SELECT e.id, json_agg(json_build_object(
             'id', ev.id, 'title', ev.title, 'start_date', ev.start_date,
             'sequence_index', ev.sequence_index
           ) ORDER BY ev.sequence_index) AS events
         FROM ${OWN_EVENTS}
         WHERE e.athlete_id = $1
         GROUP BY e.id
       ) own
       JOIN nk_training_program_enrollments e ON e.id = own.id
       LEFT JOIN nk_training_programs p ON p.id = e.training_program_id
       ORDER BY e.start_date DESC, e.id DESC`,
      [athleteId]
    );
    res.json({ enrollments });
  })
);

// Those of an enrollment's events from this one on, and whether somebody else
// is on them too.
async function eventsFrom(client, enrollmentId, sequenceIndex = 0) {
  // Two who leave at the same time mustn't both leave it to the other.
  await client.query(
    `SELECT 1 FROM ${OWN_EVENTS} WHERE e.id = $1 ORDER BY ev.id FOR UPDATE OF ev`,
    [enrollmentId]
  );
  const { rows } = await client.query(
    `SELECT ev.id, EXISTS (
       SELECT 1 FROM nk_event_athletes
       WHERE event_id = ev.id AND athlete_id <> e.athlete_id
     ) AS shared
     FROM ${OWN_EVENTS}
     WHERE e.id = $1 AND ev.sequence_index >= $2`,
    [enrollmentId, sequenceIndex]
  );
  return {
    shared: rows.filter((r) => r.shared).map((r) => r.id),
    alone: rows.filter((r) => !r.shared).map((r) => r.id),
  };
}

// Takes one athlete, with their marks, off events that others stay on.
async function leaveEvents(client, eventIds, athleteId) {
  await client.query(
    `DELETE FROM nk_event_item_athlete_status s USING nk_event_items i
     WHERE i.id = s.item_id AND i.event_id = ANY($1::int[]) AND s.athlete_id = $2`,
    [eventIds, athleteId]
  );
  for (const table of ["nk_event_athlete_status", "nk_event_athletes"]) {
    await client.query(
      `DELETE FROM ${table} WHERE event_id = ANY($1::int[]) AND athlete_id = $2`,
      [eventIds, athleteId]
    );
  }
  // It may have been theirs alone before others joined.
  await client.query(
    `UPDATE nk_events SET program_enrollment_id = NULL WHERE id = ANY($1::int[])`,
    [eventIds]
  );
}

async function takeOffGoogle(eventIds, athleteId) {
  for (const eventId of eventIds) {
    const { rows } = await pool.query(
      `SELECT athlete_id FROM nk_event_athletes WHERE event_id = $1`,
      [eventId]
    );
    await takeOffGoogleCalendar(eventId, [athleteId], rows.map((r) => r.athlete_id));
  }
}

// The same event once more, for this athlete alone, with their marks.
async function copyForAthlete(client, eventId, { id: enrollmentId, athlete_id: athleteId }) {
  const { rows } = await client.query(
    `INSERT INTO nk_events
       (title, event_type, club_id, start_date, end_date, start_time, end_time, daily_times,
        location, venue_id, kata_id, notes, training_module_id, icon, sequence_index,
        program_enrollment_id)
     SELECT title, event_type, club_id, start_date, end_date, start_time, end_time, daily_times,
        location, venue_id, kata_id, notes, training_module_id, icon, sequence_index, $2
     FROM nk_events WHERE id = $1
     RETURNING id`,
    [eventId, enrollmentId]
  );
  const copyId = rows[0].id;
  await client.query(
    `INSERT INTO nk_event_athletes (event_id, athlete_id) VALUES ($1, $2)`,
    [copyId, athleteId]
  );
  await client.query(
    `UPDATE nk_event_athlete_status SET event_id = $2 WHERE event_id = $1 AND athlete_id = $3`,
    [eventId, copyId, athleteId]
  );
  const { rows: items } = await client.query(
    `SELECT id FROM nk_event_items WHERE event_id = $1 ORDER BY id`,
    [eventId]
  );
  for (const item of items) {
    const { rows: copies } = await client.query(
      `INSERT INTO nk_event_items
         (event_id, item_type, title, item_date, start_time, end_time, time_is_placeholder,
          notes, training_module_id, training_module_item_id, kata_id, recurrence_id)
       SELECT $2, item_type, title, item_date, start_time, end_time, time_is_placeholder,
          notes, training_module_id, training_module_item_id, kata_id, recurrence_id
       FROM nk_event_items WHERE id = $1
       RETURNING id`,
      [item.id, copyId]
    );
    await client.query(
      `UPDATE nk_event_item_athlete_status SET item_id = $2
       WHERE item_id = $1 AND athlete_id = $3`,
      [item.id, copies[0].id, athleteId]
    );
  }
  return copyId;
}

// Shifts an enrollment's events from a chosen anchor session onward by
// the delta between that session's *current* date (which may already
// differ from its originally-generated date, if it was individually
// dragged) and `new_start_date`. Compared by sequence_index, not date -
// date-based comparison breaks the moment any other event in the same
// enrollment has been individually rescheduled out of order. What the athlete
// does together with others stays there for them, and moves as a copy.
router.patch(
  "/enrollments/:id/shift",
  asyncHandler(async (req, res) => {
    const { from_event_id, new_start_date } = req.body ?? {};
    if (!from_event_id || !new_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(new_start_date)) {
      return res.status(400).json({
        error: { message: "from_event_id and new_start_date (YYYY-MM-DD) are required" },
      });
    }

    const { rows: enrollRows } = await pool.query(
      `SELECT id, athlete_id FROM nk_training_program_enrollments WHERE id = $1`,
      [req.params.id]
    );
    if (enrollRows.length === 0) {
      return res.status(404).json({ error: { message: "Training programme not found" } });
    }
    const enrollment = enrollRows[0];
    if (!(await isEnrollmentManager(req.user, enrollment))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows: anchorRows } = await pool.query(
      `SELECT ev.start_date, ev.sequence_index FROM ${OWN_EVENTS}
       WHERE ev.id = $1 AND e.id = $2`,
      [from_event_id, enrollment.id]
    );
    if (anchorRows.length === 0 || anchorRows[0].sequence_index == null) {
      return res
        .status(400)
        .json({ error: { message: "from_event_id is not part of this enrollment" } });
    }
    const anchor = anchorRows[0];

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { shared, alone } = await eventsFrom(
        client,
        enrollment.id,
        anchor.sequence_index
      );
      const toMove = [...alone];
      for (const eventId of shared) {
        toMove.push(await copyForAthlete(client, eventId, enrollment));
      }
      await leaveEvents(client, shared, enrollment.athlete_id);
      const { rows: shifted } = await client.query(
        `UPDATE nk_events
         SET start_date = start_date + ($1::date - $2::date),
             end_date = end_date + ($1::date - $2::date),
             updated_at = NOW()
         WHERE id = ANY($3::int[])
         RETURNING ${EVENT_FIELDS}`,
        [new_start_date, anchor.start_date, toMove]
      );
      const shiftedIds = shifted.map((e) => e.id);
      if (shiftedIds.length > 0) {
        await client.query(
          `UPDATE nk_event_items
           SET item_date = item_date + ($1::date - $2::date)
           WHERE event_id = ANY($3::int[])`,
          [new_start_date, anchor.start_date, shiftedIds]
        );
      }
      await client.query("COMMIT");

      for (const event of shifted) {
        syncToGoogleCalendar(() =>
          googleCalendar.syncEventToConnectedUsers(event, [enrollment.athlete_id])
        );
      }
      syncToGoogleCalendar(() => takeOffGoogle(shared, enrollment.athlete_id));
      res.json({ shifted_event_ids: shiftedIds });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  })
);

// Takes a whole programme off one athlete's schedule. What others are doing too
// stays for them; the rest is deleted, and with it nk_google_calendar_events,
// so what has to go from Google is read before.
router.delete(
  "/enrollments/:id",
  asyncHandler(async (req, res) => {
    const { rows: enrollRows } = await pool.query(
      `SELECT id, athlete_id FROM nk_training_program_enrollments WHERE id = $1`,
      [req.params.id]
    );
    if (enrollRows.length === 0) {
      return res.status(404).json({ error: { message: "Training programme not found" } });
    }
    const enrollment = enrollRows[0];
    if (!(await isEnrollmentManager(req.user, enrollment))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { shared, alone } = await eventsFrom(client, enrollment.id);
      const { rows: links } = await client.query(
        `SELECT gca.user_id, gca.calendar_id, gce.google_event_id, gce.event_id
         FROM nk_google_calendar_events gce
         JOIN nk_google_calendar_accounts gca ON gca.user_id = gce.user_id
         WHERE gce.event_id = ANY($1::int[])`,
        [alone]
      );
      await leaveEvents(client, shared, enrollment.athlete_id);
      await client.query(`DELETE FROM nk_events WHERE id = ANY($1::int[])`, [alone]);
      await client.query(`DELETE FROM nk_training_program_enrollments WHERE id = $1`, [
        enrollment.id,
      ]);
      await client.query("COMMIT");

      syncToGoogleCalendar(() => googleCalendar.deleteEventFromConnectedUsers(links));
      syncToGoogleCalendar(() => takeOffGoogle(shared, enrollment.athlete_id));
      res.status(204).end();
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
