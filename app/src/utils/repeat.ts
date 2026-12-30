import { addDaysStr } from "./dates";

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
// The days in the order a week is shown in, numbered as they are stored.
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

export const shortDayName = (day: number) => DAY_NAMES[day].slice(0, 3);

export interface RepeatRule {
  freq: "daily" | "weekly" | "monthly";
  interval?: number;
  // None: the weekday it starts on.
  weekdays?: number[];
  // None: the day of the month it starts on.
  day_of_month?: number | null;
}

type RepeatEnd = { type: "until"; date: string } | { type: "count"; count: number };

export interface Repeat extends RepeatRule {
  // None: the usual one, see usualEnd.
  end?: RepeatEnd;
}

// The server makes no more than this at once (api/src/routes/events.js).
export const MAX_REPEATS = 60;

export function weekdayOf(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function startOfWeek(date: string) {
  return addDaysStr(date, -WEEK.indexOf(weekdayOf(date)));
}

export function dayOfMonthOf(date: string) {
  return Number(date.slice(8, 10));
}

// About a term of classes, four weeks of days, or a year of months.
function usualEnd({ freq }: RepeatRule, start: string): RepeatEnd {
  const days = { daily: 27, weekly: 84, monthly: 364 }[freq];
  return { type: "until", date: addDaysStr(start, days) };
}

export function endOf(repeat: Repeat, start: string): RepeatEnd {
  return repeat.end ?? usualEnd(repeat, start);
}

export function weekdaysOf(repeat: RepeatRule, start: string) {
  return repeat.weekdays?.length ? repeat.weekdays : [weekdayOf(start)];
}

// Every day it takes place, worked out the same way as the server does
// (resolveOccurrenceDates in api/src/routes/events.js). One more than allowed
// is enough to know that there are too many.
export function repeatDates(repeat: Repeat, start: string): string[] {
  const end = endOf(repeat, start);
  const step = repeat.interval || 1;
  const weekdays = weekdaysOf(repeat, start);
  const dayOfMonth = repeat.day_of_month || dayOfMonthOf(start);
  const daysIntoWeek = WEEK.indexOf(weekdayOf(start));

  function takesPlace(date: string, day: number) {
    if (repeat.freq === "daily") return day % step === 0;
    if (repeat.freq === "weekly") {
      const week = Math.floor((day + daysIntoWeek) / 7);
      return week % step === 0 && weekdays.includes(weekdayOf(date));
    }
    const months =
      (Number(date.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
      Number(date.slice(5, 7)) -
      Number(start.slice(5, 7));
    return months % step === 0 && dayOfMonthOf(date) === dayOfMonth;
  }

  const dates: string[] = [];
  const most = end.type === "count" ? end.count : Infinity;
  const last = end.type === "until" ? end.date : addDaysStr(start, 366 * 5);
  let date = start;
  for (let day = 0; date <= last && dates.length < most; day++) {
    if (takesPlace(date, day)) dates.push(date);
    if (dates.length > MAX_REPEATS) break;
    date = addDaysStr(date, 1);
  }
  return dates;
}

export function repeatLabel(repeat: RepeatRule, start: string) {
  const every = (unit: string) =>
    (repeat.interval ?? 1) > 1 ? `Every ${repeat.interval} ${unit}s` : `Every ${unit}`;
  if (repeat.freq === "daily") return every("day");
  if (repeat.freq === "monthly") {
    return `${every("month")} on day ${repeat.day_of_month || dayOfMonthOf(start)}`;
  }
  const days = WEEK.filter((d) => weekdaysOf(repeat, start).includes(d));
  const names = days.map((d) => (days.length > 1 ? shortDayName(d) : DAY_NAMES[d]));
  return `${every("week")} on ${names.join(", ")}`;
}

// What the server is sent.
export function repeatRequest(repeat: Repeat, start: string) {
  return {
    freq: repeat.freq,
    interval: repeat.interval || 1,
    weekdays: repeat.freq === "weekly" ? weekdaysOf(repeat, start) : undefined,
    day_of_month:
      repeat.freq === "monthly"
        ? repeat.day_of_month || dayOfMonthOf(start)
        : undefined,
    end: endOf(repeat, start),
  };
}
