import { useId, useState } from "react";
import { shortDateLabel } from "../utils/dates";
import {
  DAY_NAMES,
  MAX_REPEATS,
  WEEK,
  dayOfMonthOf,
  endOf,
  repeatDates,
  repeatLabel,
  shortDayName,
  weekdayOf,
  weekdaysOf,
  type Repeat,
} from "../utils/repeat";
import { Icon } from "./Icon";
import { Field, Modal } from "./ui";

// What stops it from being saved, if anything does.
export function repeatProblem(repeat: Repeat | null, start: string) {
  if (!repeat || !start) return null;
  const times = repeatDates(repeat, start).length;
  if (times === 0) return "The last day is before the first one.";
  if (times > MAX_REPEATS) {
    return `That's more than ${MAX_REPEATS} times. Choose an earlier last day.`;
  }
  return null;
}

type Choice = "none" | "week" | "day" | "other";

function choiceOf(repeat: Repeat | null): Choice {
  if (!repeat) return "none";
  if ((repeat.interval ?? 1) > 1 || repeat.end?.type === "count") return "other";
  if (repeat.freq === "daily") return "day";
  return repeat.freq === "weekly" && !repeat.weekdays?.length ? "week" : "other";
}

const BOX = "min-h-[44px] rounded-xl border border-stone-300 bg-white px-3";

// How often something repeats, in one row. It opens the usual answers, with the
// last day filled in; "Other" has the rest.
export function RepeatField({
  start,
  value,
  onChange,
}: {
  start: string;
  value: Repeat | null;
  onChange: (repeat: Repeat | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState(choiceOf(value) === "other");
  const id = useId();
  const choice = other ? "other" : choiceOf(value);
  const dates = value && start ? repeatDates(value, start) : [];
  const problem = repeatProblem(value, start);

  function choose(next: Choice) {
    setOther(next === "other");
    if (next === "none") onChange(null);
    if (next === "week") onChange({ freq: "weekly" });
    if (next === "day") onChange({ freq: "daily" });
    // From here every day can be changed, so it starts with the week.
    if (next === "other" && value?.freq !== "monthly") {
      onChange({ ...value, freq: "weekly" });
    }
  }

  const summary = dates.length > 0 &&
    !problem &&
    `${dates.length} ${dates.length === 1 ? "time" : "times"}, until ${shortDateLabel(
      dates[dates.length - 1]
    )}`;

  const choices: [Choice, string, string?][] = [
    ["none", "Does not repeat"],
    ["week", `Every week on ${DAY_NAMES[weekdayOf(start)]}`],
    ["day", "Every day"],
    ["other", "Other", "Several days, every 2 weeks, monthly"],
  ];

  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-label`} className="text-sm font-medium text-stone-900">
        Repeats
      </span>
      <button
        type="button"
        id={`${id}-field`}
        aria-labelledby={`${id}-label ${id}-field`}
        onClick={() => setOpen(true)}
        className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-stone-300 px-3 py-2 text-left"
      >
        <span className="flex min-w-0 flex-col">
          <span className={value ? "" : "text-stone-600"}>
            {value ? repeatLabel(value, start) : "No"}
          </span>
          {summary && <span className="text-sm text-stone-600">{summary}</span>}
        </span>
        <Icon name="chevron" size={20} className="shrink-0 text-stone-600" />
      </button>
      {problem && (
        <p role="alert" className="text-sm text-red-700">
          {problem}
        </p>
      )}

      <Modal open={open} onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-300">
            {choices.map(([key, label, hint]) => {
              const on = choice === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose(key)}
                  className={`flex min-h-[48px] items-center justify-between gap-3 px-3 py-2 text-left ${
                    on ? "bg-green-50 font-medium text-green-800" : ""
                  }`}
                >
                  <span className="flex flex-col">
                    {label}
                    {hint && !on && (
                      <span className="text-sm text-stone-600">{hint}</span>
                    )}
                  </span>
                  {on && <span aria-hidden>✓</span>}
                </button>
              );
            })}
          </div>

          {value && choice === "other" && (
            <OtherRepeat start={start} value={value} onChange={onChange} />
          )}

          {value && endOf(value, start).type === "until" && (
            <Field label="Last day">
              <input
                type="date"
                min={start}
                value={(endOf(value, start) as { date: string }).date}
                onChange={(e) =>
                  e.target.value &&
                  onChange({ ...value, end: { type: "until", date: e.target.value } })
                }
                className={BOX}
              />
            </Field>
          )}
          {problem ? (
            <p className="text-sm text-red-700">{problem}</p>
          ) : (
            summary && (
              <p className="text-stone-900">
                {summary}.
                {dates[0] !== start && ` The first is on ${shortDateLabel(dates[0])}.`}
              </p>
            )
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white"
          >
            Done
          </button>
        </div>
      </Modal>
    </div>
  );
}

function OtherRepeat({
  start,
  value,
  onChange,
}: {
  start: string;
  value: Repeat;
  onChange: (repeat: Repeat) => void;
}) {
  const days = weekdaysOf(value, start);

  function toggleDay(day: number) {
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    if (next.length > 0) onChange({ ...value, weekdays: next });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[5rem_1fr] items-end gap-3">
        <Field label="Every">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={52}
            value={value.interval ?? 1}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              onChange({
                ...value,
                interval: Math.min(52, Math.max(1, Number(e.target.value) || 1)),
              })
            }
            className={`${BOX} w-full`}
          />
        </Field>
        <select
          aria-label="Weeks or months"
          value={value.freq}
          onChange={(e) =>
            onChange({ freq: e.target.value as Repeat["freq"], interval: value.interval })
          }
          className={BOX}
        >
          {(["weekly", "monthly"] as const).map((freq) => (
            <option key={freq} value={freq}>
              {freq === "weekly" ? "week" : "month"}
              {(value.interval ?? 1) > 1 ? "s" : ""}
            </option>
          ))}
        </select>
      </div>

      {value.freq === "weekly" ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-stone-900">On</span>
          <div className="grid grid-cols-7 gap-1">
            {WEEK.map((day) => {
              const on = days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  aria-label={DAY_NAMES[day]}
                  onClick={() => toggleDay(day)}
                  className={`min-h-[44px] rounded-xl border text-sm font-medium ${
                    on
                      ? "border-green-200 bg-green-50 text-green-800"
                      : "border-stone-300 text-stone-900"
                  }`}
                >
                  {shortDayName(day)}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <Field label="On day">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            value={value.day_of_month ?? dayOfMonthOf(start)}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              onChange({
                ...value,
                day_of_month: Math.min(31, Math.max(1, Number(e.target.value) || 1)),
              })
            }
            className={`${BOX} w-20`}
          />
        </Field>
      )}

      <Field label="Stops">
        <select
          value={value.end?.type ?? "until"}
          onChange={(e) =>
            onChange({
              ...value,
              end: e.target.value === "count" ? { type: "count", count: 10 } : undefined,
            })
          }
          className={BOX}
        >
          <option value="until">On a day</option>
          <option value="count">After a number of times</option>
        </select>
      </Field>
      {value.end?.type === "count" && (
        <Field label="How many times">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_REPEATS}
            value={value.end.count}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              onChange({
                ...value,
                end: { type: "count", count: Math.max(1, Number(e.target.value) || 1) },
              })
            }
            className={`${BOX} w-20`}
          />
        </Field>
      )}
    </div>
  );
}
