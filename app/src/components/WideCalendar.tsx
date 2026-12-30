import { shortDateLabel, todayStr } from "../utils/dates";
import { laneStyle, lanesOf } from "../utils/lanes";
import { TypeIcon } from "./ui";
import { inkOf } from "./Icon";

// The week and the month on a computer, where there's room for what a phone
// leaves out: the days of a week side by side, and the names of the classes
// in the month.

export interface CalendarEntry {
  id: number;
  title: string;
  // As the list says it: "18:00–19:30", "until 12:00", or nothing.
  time: string;
  // In minutes from midnight; null for a whole day.
  start: number | null;
  end: number | null;
  icon: string;
  iconUrl: string | null;
  color: string;
  mark: "completed" | "failed" | null;
  isOpen: boolean;
}

interface Props {
  days: string[];
  entriesOn: (date: string) => CalendarEntry[];
  onOpen: (id: number) => void;
  onGoToDay: (date: string) => void;
}

const COLUMNS = "grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]";
const OPEN = "aria-[current=true]:ring-2 aria-[current=true]:ring-red-600";
const MIN_HEIGHT = 24;

function Mark({ entry, size }: { entry: CalendarEntry; size: number }) {
  if (entry.mark) {
    const done = entry.mark === "completed";
    return (
      <span className={`font-semibold ${done ? "text-green-800" : "text-red-700"}`}>
        <span aria-hidden>{done ? "✓" : "✗"}</span>
        <span className="sr-only">{done ? "Done:" : "Missed:"}</span>
      </span>
    );
  }
  return (
    <span className="shrink-0" style={{ color: inkOf(entry.color) }}>
      <TypeIcon icon={entry.icon} iconUrl={entry.iconUrl} size={size} />
    </span>
  );
}

// One line: what it is, when it starts and its name.
function Line({
  entry,
  onOpen,
}: {
  entry: CalendarEntry;
  onOpen: (id: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(entry.id);
      }}
      aria-current={entry.isOpen}
      title={entry.title}
      className={`flex h-6 w-full items-center gap-1 rounded px-1 text-left text-sm text-stone-900 hover:bg-stone-100 ${OPEN}`}
    >
      <Mark entry={entry} size={14} />
      {entry.start !== null && (
        <span className="shrink-0 text-stone-600">{entry.time.split("–")[0]}</span>
      )}
      <span className="truncate">{entry.title}</span>
    </button>
  );
}

export function WideWeek({
  days,
  entriesOn,
  onOpen,
  onGoToDay,
  hours,
  hourHeight,
}: Props & { hours: number[]; hourHeight: number }) {
  const first = hours[0] * 60;
  const height = hours.length * hourHeight;
  const y = (minutes: number) => ((minutes - first) / 60) * hourHeight;

  return (
    <div data-wide className="rounded-lg border border-stone-200 bg-white">
      <div
        className={`${COLUMNS} sticky top-14 z-[5] rounded-t-lg border-b border-stone-200 bg-white`}
      >
        <span />
        {days.map((date) => {
          const isToday = date === todayStr();
          return (
            <div key={date} className="border-l border-stone-200 p-1">
              <button
                type="button"
                onClick={() => onGoToDay(date)}
                className={`min-h-[36px] w-full rounded text-sm font-semibold ${
                  isToday
                    ? "bg-red-600 text-white"
                    : "text-stone-900 hover:bg-stone-100"
                }`}
              >
                {shortDateLabel(date)}
              </button>
              {entriesOn(date)
                .filter((e) => e.start === null)
                .map((e) => (
                  <Line key={e.id} entry={e} onOpen={onOpen} />
                ))}
            </div>
          );
        })}
      </div>

      <div className={`${COLUMNS} relative`} style={{ height }}>
        {hours.map((hour, i) => (
          <div
            key={hour}
            className={`pointer-events-none absolute inset-x-0 ${
              i > 0 ? "border-t border-stone-200" : ""
            }`}
            style={{ top: i * hourHeight }}
          >
            <span className="block w-14 pr-2 pt-0.5 text-right text-sm text-stone-600">
              {String(hour).padStart(2, "0")}:00
            </span>
          </div>
        ))}
        <span />
        {days.map((date) => {
          const timed = entriesOn(date).flatMap((e) => {
            if (e.start === null || e.end === null) return [];
            // One that starts before six, or ends after midnight, still
            // shows at the edge.
            const top = Math.max(0, Math.min(y(e.start), height - MIN_HEIGHT));
            const bottom = Math.min(Math.max(y(e.end), top + MIN_HEIGHT), height);
            return [{ entry: e, id: e.id, start: top, end: bottom }];
          });
          const lanes = lanesOf(timed);
          return (
            <div key={date} className="relative border-l border-stone-200">
              {timed.map(({ entry, start, end }) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onOpen(entry.id)}
                  aria-current={entry.isOpen}
                  title={`${entry.time} ${entry.title}`}
                  className={`absolute overflow-hidden rounded border border-l-4 border-stone-300 px-1.5 text-left text-sm leading-tight text-stone-900 hover:z-[1] hover:shadow-md ${OPEN} ${
                    entry.mark === "completed"
                      ? "bg-green-50"
                      : entry.mark === "failed"
                        ? "bg-red-50"
                        : "bg-stone-50"
                  }`}
                  style={{
                    top: start + 1,
                    height: end - start - 2,
                    borderLeftColor: entry.color,
                    ...laneStyle(lanes.get(entry.id), 2),
                  }}
                >
                  <span className="flex items-center gap-1 font-medium">
                    <Mark entry={entry} size={14} />
                    <span className="truncate">{entry.title}</span>
                  </span>
                  <span className="block truncate text-stone-600">{entry.time}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function WideMonth({
  days,
  month,
  entriesOn,
  onOpen,
  onGoToDay,
  height,
}: Props & { month: string; height: number }) {
  const rowHeight = Math.max(112, Math.floor(height / (days.length / 7)));
  // As many lines as fit under the day, the last one for "+2 more".
  const lines = Math.floor((rowHeight - 40) / 24);

  return (
    <div
      data-wide
      className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200"
    >
      {days.slice(0, 7).map((date) => (
        <span
          key={date}
          className="bg-white py-1.5 text-center text-sm font-semibold text-stone-600"
        >
          {shortDateLabel(date).split(" ")[0]}
        </span>
      ))}
      {days.map((date) => {
        const entries = entriesOn(date);
        const shown = entries.length > lines ? lines - 1 : lines;
        const isToday = date === todayStr();
        return (
          <div
            key={date}
            onClick={() => onGoToDay(date)}
            className={`flex cursor-pointer flex-col p-1 ${
              date.startsWith(month) ? "bg-white" : "bg-stone-100"
            }`}
            style={{ minHeight: rowHeight }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onGoToDay(date);
              }}
              aria-label={shortDateLabel(date)}
              className={`mb-0.5 h-7 w-7 rounded-full text-sm font-semibold ${
                isToday
                  ? "bg-red-600 text-white"
                  : date.startsWith(month)
                    ? "text-stone-900 hover:bg-stone-100"
                    : "text-stone-600 hover:bg-stone-200"
              }`}
            >
              {Number(date.slice(8, 10))}
            </button>
            {entries.slice(0, shown).map((e) => (
              <Line key={e.id} entry={e} onOpen={onOpen} />
            ))}
            {entries.length > shown && (
              <span className="px-1 text-sm leading-6 text-stone-600">
                +{entries.length - shown} more
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
