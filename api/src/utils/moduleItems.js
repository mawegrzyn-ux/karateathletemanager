// An exercise on an event gets its picture, video and dose from the session it
// is linked to. Its title, note and type are copies, made here and kept up to
// date here, so that a coach can also change them on just the one event.
function eventItemFor(item) {
  return {
    item_type: item.item_type === "rest" ? "rest" : "training",
    title: moduleItemTitle(item).slice(0, 200), // what an event's item can hold
    notes: item.explanation,
  };
}

// The title and exercises of these sessions, by session id, for putting them
// on events within client's transaction. Until that is over no exercise can
// change (changeSession, trainingModules.js): the copies would miss it.
async function sessionsToCopy(client, moduleIds) {
  const { rows: modules } = await client.query(
    `SELECT id, title FROM nk_training_modules
     WHERE id = ANY($1::int[]) ORDER BY id FOR SHARE`,
    [moduleIds]
  );
  const { rows: items } = await client.query(
    `SELECT id, module_id, item_type, name, explanation, sets, reps, duration_seconds, distance_meters
     FROM nk_training_module_items
     WHERE module_id = ANY($1::int[]) ORDER BY position`,
    [moduleIds]
  );
  return new Map(
    modules.map(({ id, title }) => [
      id,
      { title, items: items.filter((item) => item.module_id === id) },
    ])
  );
}

// Brings along the copies on events from today on when an exercise changes
// from `before` to `after`. What a coach has changed on the event stays.
async function updateEventItems(client, before, after) {
  const from = eventItemFor(before);
  const to = eventItemFor(after);
  await client.query(
    `UPDATE nk_event_items SET
       item_type = CASE WHEN item_type = $2 THEN $3 ELSE item_type END,
       title = CASE WHEN title = ANY($4::text[]) THEN $5 ELSE title END,
       notes = CASE WHEN notes IS NOT DISTINCT FROM $6 THEN $7 ELSE notes END
     WHERE training_module_item_id = $1 AND item_date >= CURRENT_DATE`,
    [
      before.id,
      from.item_type,
      to.item_type,
      [from.title, formerModuleItemTitle(before)],
      to.title,
      from.notes,
      to.notes,
    ]
  );
}

// How an exercise or rest from a training session reads in one line:
// "Oi-zuki — 3 × 10", "Rest 1 min". The app writes it out the same way in
// the session itself (itemSummary, app/src/components/TrainingModuleView.tsx),
// so a change here goes there too.
function moduleItemTitle(item) {
  const dose = formatDose(item);
  if (item.item_type === "rest") return dose ? `Rest ${dose}` : "Rest";
  return dose ? `${exerciseName(item)} — ${dose}` : exerciseName(item);
}

const exerciseName = ({ name }) => (name || "").trim() || "Untitled exercise";

function formatDose({ item_type, sets, reps, duration_seconds, distance_meters }) {
  const time = duration_seconds ? formatSeconds(duration_seconds) : null;
  if (item_type === "rest") return time;

  const each = [
    reps ? (sets ? `${reps}` : count(reps, "rep")) : null,
    time,
    distance_meters ? `${distance_meters} m` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!sets) return each || null;
  return each ? `${sets} × ${each}` : count(sets, "set");
}

const count = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;

function formatSeconds(seconds) {
  return [
    [Math.floor(seconds / 3600), "h"],
    [Math.floor(seconds / 60) % 60, "min"],
    [seconds % 60, "s"],
  ]
    .filter(([amount]) => amount > 0)
    .map(([amount, unit]) => `${amount} ${unit}`)
    .join(" ");
}

// The same line as it was written until December 2026, which is how titles
// from before then are told from ones a coach has typed. Not those that were
// only the name: that can just as well be what a coach made of it. Can go once
// those events are over.
function formerModuleItemTitle(item) {
  if (item.item_type === "rest") return `Rest ${item.duration_seconds}s`;
  const dose = item.distance_meters
    ? `${item.distance_meters}m`
    : `${item.duration_seconds}s`;
  return `${exerciseName(item)} — ${dose}`;
}

module.exports = { eventItemFor, sessionsToCopy, updateEventItems };
