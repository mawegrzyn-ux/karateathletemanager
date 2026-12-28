// Shared date helpers for anything that groups events/entries by day and
// windows them around "today" (Schedule.tsx's list view, the athlete
// Training tab's log) - kept in one place so the two don't drift apart.

export function todayStr() {
  return dayOf(new Date());
}

// The day on this phone's calendar, for a moment ("created_at").
export function dayOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function addDaysStr(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Buckets any list of dated items into date-headed groups, sorted
// chronologically - the shape every date-grouped list view (Schedule.tsx's
// list view, the athlete Training tab's log) renders sections from.
export function groupByDate<T>(
  items: T[],
  getDate: (item: T) => string
): { date: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const date = getDate(item);
    if (!map.has(date)) map.set(date, []);
    map.get(date)!.push(item);
  }
  return [...map.entries()]
    .map(([date, items]) => ({ date, items }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function shortMonthDay(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// "Mon 1 Mar" for a date in a row, in the word order of the phone's own
// language; the year only when it isn't this one.
export function shortDateLabel(dateStr: string) {
  const label = new Date(`${dateStr}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: dateStr.startsWith(todayStr().slice(0, 4)) ? undefined : "numeric",
    timeZone: "UTC",
  });
  // With a year, British English is given a comma: "Mon, 1 Mar 2027".
  return label.replace(/^(\p{L}+), (?=\d)/u, "$1 ");
}

// "1 Mar 2025" for something on record: a birthday, a grading, a result.
// Nobody needs the weekday of those, but the year always counts.
export function recordDateLabel(dateStr: string) {
  return new Date(`${dateStr}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function dateLabel(dateStr: string) {
  const today = todayStr();
  if (dateStr === today) return `Today (${shortMonthDay(dateStr)})`;
  if (dateStr === addDaysStr(today, 1)) return `Tomorrow (${shortMonthDay(dateStr)})`;
  if (dateStr === addDaysStr(today, -1)) return `Yesterday (${shortMonthDay(dateStr)})`;
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// The day and time of a moment on this phone, as date and time boxes want it.
export function splitLocalDateTime(d: Date) {
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
  return { date: dayOf(d), time };
}

const DAY_MINUTES = 24 * 60;

function timeToMinutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function minutesBetween(
  startDate: string,
  startTime: string,
  endDate: string,
  endTime: string
) {
  const days = Math.round(
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) /
      (DAY_MINUTES * 60000)
  );
  return days * DAY_MINUTES + timeToMinutes(endTime) - timeToMinutes(startTime);
}

export function addMinutes(date: string, time: string, minutes: number) {
  const total = timeToMinutes(time) + minutes;
  const clock = ((total % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return {
    date: addDaysStr(date, Math.floor(total / DAY_MINUTES)),
    time: `${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(
      clock % 60
    ).padStart(2, "0")}`,
  };
}

export function formatDuration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
