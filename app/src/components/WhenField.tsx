import { useId, useState, type ReactNode } from "react";
import {
  addDaysStr,
  addMinutes,
  dateLabel,
  formatDuration,
  minutesBetween,
  shortDateLabel,
  splitLocalDateTime,
} from "../utils/dates";
import { Icon } from "./Icon";
import { DurationDial, Modal } from "./ui";

export interface When {
  start_date: string;
  end_date: string;
  // Both empty: the whole day.
  start_time: string;
  end_time: string;
  daily_times: boolean;
}

const HALF_HOUR = 30;

// The next half hour from now, and an hour of it.
export function nextHalfHour(minutes = 60): When {
  const now = splitLocalDateTime(new Date());
  const past = Number(now.time.slice(3)) % HALF_HOUR;
  const start = addMinutes(now.date, now.time, HALF_HOUR - past);
  return lasting(start.date, start.time, minutes);
}

export function lasting(date: string, time: string, minutes: number): When {
  const end = addMinutes(date, time, minutes);
  return {
    start_date: date,
    start_time: time,
    end_date: end.date,
    end_time: end.time,
    daily_times: false,
  };
}

function lengthOf(when: When) {
  return minutesBetween(
    when.start_date,
    when.start_time,
    when.end_date,
    when.end_time || when.start_time
  );
}

// What stops it from being saved, if anything does.
function whenProblem(when: When) {
  const backwards = when.start_time
    ? lengthOf(when) < 0
    : when.end_date < when.start_date;
  return backwards ? "It ends before it starts." : null;
}

function says(when: When): [string, string] {
  const severalDays = when.start_date !== when.end_date;
  // "until 01:00" is still the same evening.
  if (severalDays && (!when.start_time || lengthOf(when) >= 24 * 60)) {
    const days = `${shortDateLabel(when.start_date)} – ${shortDateLabel(when.end_date)}`;
    if (!when.start_time) return [days, "All day"];
    return [
      days,
      when.daily_times
        ? `${when.start_time} to ${when.end_time} every day`
        : `From ${when.start_time} until ${when.end_time}`,
    ];
  }
  const day = dateLabel(when.start_date);
  if (!when.start_time) return [day, "All day"];
  const length = lengthOf(when);
  return [
    `${day} · ${when.start_time}`,
    length > 0 ? `${formatDuration(length)}, ends ${when.end_time}` : "",
  ];
}

const BOX = "min-h-[44px] w-full rounded-xl border border-stone-300 px-3 text-base";

// Date, time and length in one field. It opens one pop-up with all of them, so
// that a class next Tuesday for an hour and a half is one stop, not three.
// Closing it is what changes the value, once.
export function WhenField({
  value: saved,
  onChange,
}: {
  value: When;
  onChange: (when: When) => unknown;
}) {
  const [draft, setDraft] = useState<When | null>(null);
  const [untilAnotherDay, setUntilAnotherDay] = useState(false);
  const id = useId();
  const value = draft ?? saved;
  const allDay = !value.start_time;
  const severalDays =
    untilAnotherDay ||
    (value.start_date !== value.end_date &&
      (allDay || lengthOf(value) >= 24 * 60));
  const problem = whenProblem(value);
  const [first, second] = says(saved);

  function close() {
    setDraft(null);
    setUntilAnotherDay(false);
    const changed = (Object.keys(value) as (keyof When)[]).some(
      (key) => value[key] !== saved[key]
    );
    if (changed && !problem) onChange(value);
  }

  // The end moves along with the start, so the length stays.
  function moveStart(date: string, time: string) {
    if (!date || (!allDay && !time)) return;
    if (allDay) {
      const days = Math.max(
        0,
        minutesBetween(value.start_date, "00:00", value.end_date, "00:00")
      );
      const end = addMinutes(date, "00:00", days);
      setDraft({ ...value, start_date: date, end_date: end.date });
      return;
    }
    const length = Math.max(0, lengthOf(value));
    setDraft({ ...lasting(date, time, length), daily_times: value.daily_times });
  }

  function setAllDay(on: boolean) {
    const { start_time, end_time } = nextHalfHour();
    if (on) setDraft({ ...value, start_time: "", end_time: "", daily_times: false });
    else if (severalDays) setDraft({ ...value, start_time, end_time });
    else setDraft(lasting(value.start_date, start_time, 60));
  }

  function setSeveralDays(on: boolean) {
    setUntilAnotherDay(on);
    const { start_date } = value;
    const end_date = on ? addDaysStr(start_date, 1) : start_date;
    const next = { ...value, end_date, daily_times: false };
    setDraft(
      allDay || !whenProblem(next) ? next : lasting(start_date, value.start_time, 60)
    );
  }

  function endAt(time: string) {
    if (!time) return;
    if (severalDays) {
      setDraft({ ...value, end_time: time });
      return;
    }
    // An end before the start is after midnight.
    const length = minutesBetween("2000-01-01", value.start_time, "2000-01-01", time);
    setDraft(
      lasting(value.start_date, value.start_time, length < 0 ? length + 24 * 60 : length)
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-label`} className="text-sm font-medium text-stone-900">
        When
      </span>
      <button
        type="button"
        id={`${id}-field`}
        aria-labelledby={`${id}-label ${id}-field`}
        onClick={() => setDraft(saved)}
        className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-stone-300 px-3 py-2 text-left"
      >
        <span className="flex min-w-0 flex-col">
          <span>{first}</span>
          {second && <span className="text-sm text-stone-600">{second}</span>}
        </span>
        <Icon name="calendar" size={20} className="shrink-0 text-stone-600" />
      </button>

      <Modal open={!!draft} onClose={close}>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Labelled label={severalDays ? "First day" : "Date"} wide={!severalDays}>
              <input
                type="date"
                value={value.start_date}
                onChange={(e) => moveStart(e.target.value, value.start_time)}
                className={BOX}
              />
            </Labelled>
            {severalDays && (
              <Labelled label="Last day">
                <input
                  type="date"
                  min={value.start_date}
                  value={value.end_date}
                  onChange={(e) =>
                    e.target.value && setDraft({ ...value, end_date: e.target.value })
                  }
                  className={BOX}
                />
              </Labelled>
            )}
            {!allDay && (
              <>
                <Labelled label="Starts">
                  <input
                    type="time"
                    step={900}
                    value={value.start_time}
                    onChange={(e) => moveStart(value.start_date, e.target.value)}
                    className={BOX}
                  />
                </Labelled>
                <Labelled label="Ends">
                  <input
                    type="time"
                    step={900}
                    value={value.end_time}
                    onChange={(e) => endAt(e.target.value)}
                    className={BOX}
                  />
                </Labelled>
              </>
            )}
          </div>

          {!allDay && !severalDays && (
            <div className="relative self-center">
              <DurationDial
                size={190}
                minutes={Math.max(0, lengthOf(value))}
                onChange={(minutes) =>
                  setDraft(lasting(value.start_date, value.start_time, minutes))
                }
              />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-lg font-bold text-stone-900">
                {formatDuration(Math.max(0, lengthOf(value)))}
              </span>
            </div>
          )}

          <div className="flex flex-col">
            <Tick checked={allDay} onChange={setAllDay}>
              All day
            </Tick>
            <Tick checked={severalDays} onChange={setSeveralDays}>
              Several days
            </Tick>
            {severalDays && !allDay && (
              <Tick
                checked={value.daily_times}
                onChange={(daily_times) => setDraft({ ...value, daily_times })}
              >
                The same times every day
              </Tick>
            )}
          </div>

          {problem && <p className="text-sm text-red-700">{problem}</p>}
          <button
            type="button"
            onClick={close}
            disabled={!!problem}
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </Modal>
    </div>
  );
}

function Labelled({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${wide ? "col-span-2" : ""}`}>
      <span className="text-sm font-medium text-stone-900">{label}</span>
      {children}
    </label>
  );
}

function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-[44px] items-center gap-3 text-stone-900">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 accent-red-600"
      />
      {children}
    </label>
  );
}
