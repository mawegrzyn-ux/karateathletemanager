const { Router } = require("express");
const pool = require("../db/pool");
const transaction = require("../db/transaction");
const authorize = require("../middleware/authorize");
const asyncHandler = require("../utils/asyncHandler");
const { updateEventItems } = require("../utils/moduleItems");

const router = Router();

const ITEM_TYPES = ["exercise", "rest"];
const MAX_SETS = 50;
const MAX_REPS = 1000;
const MAX_DURATION_SECONDS = 6 * 60 * 60; // 6 hours
const MAX_DISTANCE_METERS = 100000; // 100km

const MODULE_QUERY = `
  SELECT tm.id, tm.title, tm.explanation, tm.type_id, tmt.name AS type_name,
    tm.icon, tmt.icon AS type_icon, tmt.icon_url AS type_icon_url,
    tmt.bg_color AS type_bg_color, tm.archived,
    tm.created_at, tm.updated_at,
    COALESCE(
      json_agg(json_build_object(
        'id', i.id, 'position', i.position, 'item_type', i.item_type,
        'name', i.name, 'explanation', i.explanation, 'video_url', i.video_url,
        'image_url', i.image_url,
        'sets', i.sets, 'reps', i.reps, 'duration_seconds', i.duration_seconds,
        'distance_meters', i.distance_meters
      ) ORDER BY i.position) FILTER (WHERE i.id IS NOT NULL),
      '[]'
    ) AS items
  FROM nk_training_modules tm
  LEFT JOIN nk_training_module_types tmt ON tmt.id = tm.type_id
  LEFT JOIN nk_training_module_items i ON i.module_id = tm.id
  GROUP BY tm.id, tmt.name, tmt.icon, tmt.icon_url, tmt.bg_color
`;

function validIcon(icon) {
  return icon == null || (typeof icon === "string" && icon.length <= 8);
}

router.use(authorize());

// What one exercise is saved with. A problem is thrown as { status, message },
// which the end of this file turns into the answer.
function checkItem(item) {
  const it = item ?? {};
  if (!ITEM_TYPES.includes(it.item_type)) {
    throw { status: 400, message: "Each item needs a valid item_type" };
  }

  const sets = it.sets != null ? Number(it.sets) : null;
  const reps = it.reps != null ? Number(it.reps) : null;
  const duration = it.duration_seconds != null ? Number(it.duration_seconds) : null;
  const distance = it.distance_meters != null ? Number(it.distance_meters) : null;
  if (sets != null && (!Number.isInteger(sets) || sets <= 0 || sets > MAX_SETS)) {
    throw { status: 400, message: `sets must be a whole number between 1 and ${MAX_SETS}` };
  }
  if (reps != null && (!Number.isInteger(reps) || reps <= 0 || reps > MAX_REPS)) {
    throw { status: 400, message: `reps must be a whole number between 1 and ${MAX_REPS}` };
  }
  if (
    duration != null &&
    (!Number.isInteger(duration) || duration <= 0 || duration > MAX_DURATION_SECONDS)
  ) {
    throw {
      status: 400,
      message: `duration must be a whole number of seconds between 1 and ${MAX_DURATION_SECONDS}`,
    };
  }
  if (
    distance != null &&
    (!Number.isInteger(distance) || distance <= 0 || distance > MAX_DISTANCE_METERS)
  ) {
    throw {
      status: 400,
      message: `distance must be a whole number of meters between 1 and ${MAX_DISTANCE_METERS}`,
    };
  }

  return {
    item_type: it.item_type,
    name: it.item_type === "exercise" ? it.name ?? null : null,
    explanation: it.explanation ?? null,
    video_url: it.video_url ?? null,
    image_url: it.image_url ?? null,
    sets,
    reps,
    duration_seconds: duration,
    distance_meters: distance,
  };
}

async function insertItem(client, moduleId, position, it) {
  const { rows } = await client.query(
    `INSERT INTO nk_training_module_items
       (module_id, position, item_type, name, explanation, video_url, image_url, sets, reps, duration_seconds, distance_meters)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      moduleId,
      position,
      it.item_type,
      it.name,
      it.explanation,
      it.video_url,
      it.image_url,
      it.sets,
      it.reps,
      it.duration_seconds,
      it.distance_meters,
    ]
  );
  return rows[0];
}

// Runs work(client) with the session to itself: changes to it take turns.
function changeSession(moduleId, work) {
  return transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE nk_training_modules SET updated_at = NOW() WHERE id = $1`,
      [moduleId]
    );
    if (rowCount === 0) throw { status: 404, message: "Training session not found" };
    return work(client);
  });
}

// The app gives the exercises it adds a name of its own ("new-…") and goes on
// using that. So it never has to wait for an answer to do more, and when an
// answer got lost it can just ask again. `added` are the ones that may not
// have arrived yet: puts those that aren't there at the end, in this order.
async function addMissing(client, moduleId, added = []) {
  if (!Array.isArray(added) || !added.every(isAppKey)) {
    throw { status: 400, message: "added must be an array of keys" };
  }
  await client.query(
    `INSERT INTO nk_training_module_items (module_id, app_key, item_type, position)
     SELECT $1, app_key, 'exercise', n + (
       SELECT COALESCE(MAX(position), -1)
       FROM nk_training_module_items WHERE module_id = $1)
     FROM unnest($2::text[]) WITH ORDINALITY AS added(app_key, n)
     WHERE app_key <> ALL (
       SELECT app_key FROM nk_training_module_items
       WHERE module_id = $1 AND app_key IS NOT NULL)`,
    [moduleId, added]
  );
}

const isAppKey = (id) => typeof id === "string" && id.startsWith("new-");

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`${MODULE_QUERY} ORDER BY tm.title`);
    res.json({ modules: rows });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(`${MODULE_QUERY} HAVING tm.id = $1`, [
      req.params.id,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Training session not found" } });
    }
    res.json({ module: rows[0] });
  })
);

router.post(
  "/",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const { title, explanation, type_id, icon, items } = req.body ?? {};

    if (typeof title !== "string" || title.trim().length === 0) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if (!validIcon(icon)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }

    const moduleId = await transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO nk_training_modules (title, explanation, type_id, icon)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [title, explanation ?? null, type_id ?? null, icon || null]
      );
      const wanted = Array.isArray(items) ? items.map(checkItem) : [];
      for (const [position, it] of wanted.entries()) {
        await insertItem(client, rows[0].id, position, it);
      }
      return rows[0].id;
    });

    const { rows: full } = await pool.query(`${MODULE_QUERY} HAVING tm.id = $1`, [
      moduleId,
    ]);
    res.status(201).json({ module: full[0] });
  })
);

router.patch(
  "/:id",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const { title, explanation, type_id, icon, archived } = body;

    // Until December 2026 the app sent all the exercises again for every
    // change. Writing them all anew took them off the events they were on.
    if ("items" in body) {
      return res.status(409).json({
        error: {
          message:
            "Not saved: the app has been updated. Close it, open it again and make this change once more.",
        },
      });
    }
    if ("title" in body && (typeof title !== "string" || !title.trim())) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if ("icon" in body && !validIcon(icon)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }

    const fields = { title, explanation, type_id, icon, archived };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(key === "icon" && value === "" ? null : value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length > 0) {
      values.push(req.params.id);
      await pool.query(
        `UPDATE nk_training_modules SET ${setClauses.join(", ")}, updated_at = NOW()
         WHERE id = $${values.length}`,
        values
      );
    }

    const { rows: full } = await pool.query(`${MODULE_QUERY} HAVING tm.id = $1`, [
      req.params.id,
    ]);
    if (full.length === 0) {
      return res.status(404).json({ error: { message: "Training session not found" } });
    }
    res.json({ module: full[0] });
  })
);

// A session's exercises are changed one at a time, and only in what the coach
// changed. Each keeps its row that way, which is where events get its
// picture, video and dose from, and a coach with an older copy of the session
// on screen doesn't undo what someone else has done to the rest of it.
// :itemId is its id, or the app's own name for it (addMissing).
router.patch(
  "/:id/items/:itemId",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const { added, ...fields } = req.body ?? {};
    const item = await changeSession(req.params.id, async (client) => {
      await addMissing(client, req.params.id, added);
      const {
        rows: [before],
      } = await client.query(
        `SELECT * FROM nk_training_module_items
         WHERE $1 IN (id::text, app_key) AND module_id = $2`,
        [req.params.itemId, req.params.id]
      );
      if (!before) {
        throw { status: 404, message: "This exercise is no longer in the session" };
      }
      const after = checkItem({ ...before, ...fields });
      const { rows } = await client.query(
        `UPDATE nk_training_module_items
         SET item_type = $2, name = $3, explanation = $4, video_url = $5, image_url = $6,
           sets = $7, reps = $8, duration_seconds = $9, distance_meters = $10
         WHERE id = $1
         RETURNING *`,
        [
          before.id,
          after.item_type,
          after.name,
          after.explanation,
          after.video_url,
          after.image_url,
          after.sets,
          after.reps,
          after.duration_seconds,
          after.distance_meters,
        ]
      );
      await updateEventItems(client, before, after);
      return rows[0];
    });
    res.json({ item });
  })
);

router.delete(
  "/:id/items/:itemId",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    await changeSession(req.params.id, (client) =>
      client.query(
        `DELETE FROM nk_training_module_items
         WHERE $1 IN (id::text, app_key) AND module_id = $2`,
        [req.params.itemId, req.params.id]
      )
    );
    res.status(204).end();
  })
);

// Puts the exercises in the order of item_ids. One that isn't in it, because
// someone else has just added it, goes to the end.
router.put(
  "/:id/item-order",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const { item_ids, added } = req.body ?? {};
    if (
      !Array.isArray(item_ids) ||
      !item_ids.every((id) => Number.isInteger(id) || isAppKey(id))
    ) {
      return res
        .status(400)
        .json({ error: { message: "item_ids must be an array of ids" } });
    }
    await changeSession(req.params.id, async (client) => {
      await addMissing(client, req.params.id, added);
      await client.query(
        `UPDATE nk_training_module_items i SET position = sorted.position
         FROM (SELECT id, ROW_NUMBER() OVER (
                 ORDER BY COALESCE(
                   array_position($2::text[], id::text),
                   array_position($2::text[], app_key)
                 ), position) - 1 AS position
               FROM nk_training_module_items WHERE module_id = $1) sorted
         WHERE sorted.id = i.id`,
        [req.params.id, item_ids]
      );
    });
    res.status(204).end();
  })
);

router.delete(
  "/:id",
  authorize("coach"),
  asyncHandler(async (req, res) => {
    const inUse = await usedBy(req.params.id);
    if (inUse) {
      return res.status(409).json({ error: { message: inUse } });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_training_modules WHERE id = $1`,
      [req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Training session not found" } });
    }
    res.status(204).end();
  })
);

// Says what would be left without its exercises if a session were deleted, or
// null if nothing would. An event can use a session as a whole, for a part of
// its itinerary, or for a single exercise.
async function usedBy(moduleId) {
  const { rows } = await pool.query(
    `SELECT tm.archived,
       (SELECT COUNT(DISTINCT e.id)::int
        FROM nk_events e
        LEFT JOIN nk_event_items ei ON ei.event_id = e.id
        LEFT JOIN nk_training_module_items i ON i.id = ei.training_module_item_id
        WHERE e.end_date >= CURRENT_DATE
          AND tm.id IN (e.training_module_id, ei.training_module_id, i.module_id)
       ) AS events,
       (SELECT COUNT(DISTINCT program_id)::int
        FROM nk_training_program_sessions
        WHERE training_module_id = tm.id
       ) AS programmes
     FROM nk_training_modules tm
     WHERE tm.id = $1`,
    [moduleId]
  );
  const { archived, events, programmes } = rows[0] ?? {};
  const uses = [
    events && `${events} upcoming event${events === 1 ? "" : "s"}`,
    programmes && `${programmes} programme${programmes === 1 ? "" : "s"}`,
  ].filter(Boolean);
  if (uses.length === 0) return null;
  return `Used by ${uses.join(" and ")}.${archived ? "" : " Archive it instead."}`;
}

router.use((err, req, res, next) => {
  // Something Postgres won't take: a text that's too long, a type that's gone.
  // Not a 500, because the app sends those again.
  if (/^2[23]/.test(err.code)) {
    err = { status: 400, message: "This can't be saved as it is" };
  }
  if (!err.status) return next(err);
  res.status(err.status).json({ error: { message: err.message } });
});

module.exports = router;
