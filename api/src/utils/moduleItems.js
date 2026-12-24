// How an exercise or rest from a training session reads in one line:
// "Oi-zuki — 3 × 10", "Rest 1 min". The app writes it out the same way in
// the session itself (itemSummary, app/src/components/TrainingModuleView.tsx),
// so a change here goes there too.
function moduleItemTitle(item) {
  const dose = formatDose(item);
  if (item.item_type === "rest") return dose ? `Rest ${dose}` : "Rest";
  const name = (item.name || "").trim() || "Untitled exercise";
  return dose ? `${name} — ${dose}` : name;
}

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

module.exports = { moduleItemTitle };
