// A small localStorage-backed copy of already-seen schedule entries
// (plain JSON fields only - titles, times, types, notes; never media) so
// Schedule.tsx has something to show if a later GET /api/events request
// fails outright with no network. It's the only copy: the service worker
// deliberately keeps none (see vite.config.ts), since that would be keyed
// by the request URL, which says nothing about whose schedule it is and
// bakes in the sliding from/to date window Schedule.tsx lazy-loads with.
// This one holds one person's schedule at a time, tagged with who that is
// (localData.ts's personKey), and is keyed by event id, so anything already
// seen stays available regardless of which particular window last fetched
// it.

const KEY_PREFIX = "nk-schedule-cache";
const STORAGE_KEY = `${KEY_PREFIX}-v2`;
const MAX_CACHED_EVENTS = 500;

interface CachedEvent {
  id: number;
  start_date: string;
  end_date: string;
}

// Empty if what's saved belongs to someone else.
export function loadCachedSchedule<T extends CachedEvent>(owner: string): T[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      owner: string;
      events: T[];
    } | null;
    return saved?.owner === owner ? saved.events : [];
  } catch {
    return [];
  }
}

function saveCachedSchedule<T extends CachedEvent>(owner: string, events: T[]) {
  try {
    // If the cached set ever grows past the cap, keep the entries most
    // worth having offline: soonest-ending future events first, then
    // most-recently-ended past events - rather than an arbitrary cutoff.
    const today = new Date().toISOString().slice(0, 10);
    const sorted = [...events].sort((a, b) => {
      const aFuture = a.end_date >= today;
      const bFuture = b.end_date >= today;
      if (aFuture !== bFuture) return aFuture ? -1 : 1;
      return aFuture
        ? a.start_date.localeCompare(b.start_date)
        : b.start_date.localeCompare(a.start_date);
    });
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ owner, events: sorted.slice(0, MAX_CACHED_EVENTS) })
    );
  } catch {
    // Storage full or unavailable (e.g. private browsing) - this cache is
    // a nice-to-have, never let it break the actual page.
  }
}

// By id: an event that lasts several days can be in more than one slice of
// the schedule.
export function mergeEvents<T extends CachedEvent>(known: T[], incoming: T[]) {
  const map = new Map(known.map((e) => [e.id, e]));
  for (const e of incoming) map.set(e.id, e);
  return [...map.values()];
}

// For when `listed` is everything there is between the two dates: whatever
// else was known for them has been called off, moved or given to someone
// else.
export function replaceBetween<T extends CachedEvent>(
  known: T[],
  listed: T[],
  from: string,
  to: string
) {
  return mergeEvents(
    known.filter((e) => e.end_date < from || e.start_date > to),
    listed
  );
}

export function updateCachedSchedule<T extends CachedEvent>(
  owner: string,
  listed: T[],
  from: string,
  to: string
) {
  saveCachedSchedule(
    owner,
    replaceBetween(loadCachedSchedule<T>(owner), listed, from, to)
  );
}

// Every version of the key, not just the current one.
export function clearCachedSchedule() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(KEY_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable - nothing was saved.
  }
}
