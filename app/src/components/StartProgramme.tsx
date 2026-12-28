import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { ApiError, useApi } from "../hooks/useApi";
import type { ScheduleLists } from "../hooks/useScheduleLists";
import {
  addDaysStr,
  addMinutes,
  minutesBetween,
  shortDateLabel,
  todayStr,
} from "../utils/dates";
import {
  programmeDates,
  programmeProblem,
  type TrainingProgram,
} from "../utils/programmes";
import { weekdayOf } from "../utils/repeat";
import { StickyButton, WhereField, newEvent, usualClubId } from "./AddToSchedule";
import { useRows } from "./FormSection";
import { ListStatus, LoadFailed, Message } from "./ListStatus";
import { WhoField } from "./WhoField";
import { Badge, Drawer, Field, Spinner, TypeIcon } from "./ui";

// Puts a programme on the schedule: who it's for, the first day, and that's it.
// Without a programme it asks for that first.
export function StartProgrammeDrawer<Saved>({
  open,
  programme = null,
  lists,
  onRetry,
  isStaff,
  onClose,
  onStarted,
}: {
  open: boolean;
  programme?: TrainingProgram | null;
  lists: ScheduleLists;
  onRetry: () => void;
  // Starts it for others, and not only for themselves.
  isStaff: boolean;
  onClose: () => void;
  onStarted: (events: Saved[]) => void;
}) {
  const [picked, setPicked] = useState<TrainingProgram | null>(null);
  const chosen = programme ?? picked;

  useEffect(() => {
    if (!open) setPicked(null);
  }, [open]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={chosen ? `Start ${chosen.title}` : "Start a training programme"}
    >
      {open &&
        (!chosen ? (
          <Programmes onPick={setPicked} />
        ) : lists.failed ? (
          <LoadFailed what="types and athletes" onRetry={onRetry} />
        ) : lists.loading ? (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        ) : (
          <StartForm<Saved>
            programme={chosen}
            onOther={programme ? undefined : () => setPicked(null)}
            lists={lists}
            isStaff={isStaff}
            onStarted={onStarted}
          />
        ))}
    </Drawer>
  );
}

function Programmes({ onPick }: { onPick: (programme: TrainingProgram) => void }) {
  const { rows, failed, retry } = useRows<TrainingProgram>(
    "/training-programs",
    "programs"
  );
  const [query, setQuery] = useState("");
  const shown = (rows ?? []).filter((p) =>
    p.title.toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <div className="flex flex-col gap-3">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search training programmes..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
      <ListStatus
        what="training programmes"
        loading={!rows}
        failed={failed}
        onRetry={retry}
        shown={shown.length}
        query={query}
        onClear={() => setQuery("")}
      />
      {shown.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onPick(p)}
          className="flex min-h-[44px] items-center justify-between gap-2 rounded-2xl bg-white p-4 text-left shadow-card"
        >
          <span className="flex min-w-0 items-center gap-2 font-medium">
            {p.icon && <TypeIcon icon={p.icon} size={20} />}
            <span className="min-w-0 break-words">{p.title}</span>
          </span>
          <span className="shrink-0">
            <Badge>{weeksLabel(p.duration_weeks)}</Badge>
          </span>
        </button>
      ))}
    </div>
  );
}

export const weeksLabel = (weeks: number) => `${weeks} ${weeks === 1 ? "week" : "weeks"}`;

function nextMonday() {
  const today = todayStr();
  return addDaysStr(today, (8 - weekdayOf(today)) % 7 || 7);
}

const BOX = "min-h-[44px] w-full rounded-xl border border-stone-300 px-3";

function StartForm<Saved>({
  programme,
  onOther,
  lists,
  isStaff,
  onStarted,
}: {
  programme: TrainingProgram;
  // Back to choose another one.
  onOther?: () => void;
  lists: ScheduleLists;
  isStaff: boolean;
  onStarted: (events: Saved[]) => void;
}) {
  const api = useApi();
  const { user } = useAuth();
  const clubId = isStaff ? usualClubId(lists, !!user?.is_admin) : null;
  const [usual] = useState(() => newEvent("training", clubId, lists));
  const [athleteIds, setAthleteIds] = useState<number[]>([]);
  const [firstDay, setFirstDay] = useState(nextMonday);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [place, setPlace] = useState({
    venue_id: usual.venue_id,
    location: usual.location,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = programmeProblem(programme);

  // The end moves along with the start, as it does for a class.
  function moveStart(time: string) {
    const { start_date, start_time, end_date, end_time } = usual.when;
    const minutes =
      startTime && endTime > startTime
        ? minutesBetween(firstDay, startTime, firstDay, endTime)
        : minutesBetween(start_date, start_time, end_date, end_time);
    const end = time && addMinutes("2000-01-01", time, minutes);
    setStartTime(time);
    setEndTime(!end ? "" : end.date === "2000-01-01" ? end.time : "23:59");
  }

  async function start() {
    const missing =
      (isStaff && athleteIds.length === 0 && "Pick who it's for.") ||
      (!firstDay && "Pick the first day.") ||
      (endTime && endTime < startTime && "It ends before it starts.");
    if (missing) {
      setError(missing);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const { events } = await api.post<{ events: Saved[] }>(
        `/training-programs/${programme.id}/enroll`,
        {
          start_date: firstDay,
          // Without a time everybody trains when and where they like.
          ...(startTime && {
            start_time: startTime,
            end_time: endTime || null,
            venue_id: place.venue_id,
            location: place.location || null,
          }),
          athlete_ids: isStaff ? athleteIds : undefined,
        }
      );
      onStarted(events);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setSaving(false);
    }
  }

  const others = onOther && (
    <button
      type="button"
      onClick={onOther}
      className="-my-2 min-h-[44px] self-start font-medium text-red-700"
    >
      ← Other programmes
    </button>
  );
  if (problem) {
    return (
      <div className="flex flex-col">
        {others}
        <Message>{problem}</Message>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {others}
      {isStaff && (
        <WhoField
          athletes={lists.athletes}
          groups={[...lists.squads, ...lists.groups]}
          ids={athleteIds}
          onChange={(ids) => {
            setError(null);
            setAthleteIds(ids);
          }}
        />
      )}
      <Field label="First day">
        <input
          type="date"
          value={firstDay}
          onChange={(e) => setFirstDay(e.target.value)}
          className={BOX}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Time (optional)">
          <input
            type="time"
            step={900}
            value={startTime}
            onChange={(e) => moveStart(e.target.value)}
            className={BOX}
          />
        </Field>
        {startTime && (
          <Field label="Ends">
            <input
              type="time"
              step={900}
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className={BOX}
            />
          </Field>
        )}
      </div>
      {startTime && (
        <WhereField
          venues={lists.venues}
          venueId={place.venue_id}
          location={place.location}
          onChange={setPlace}
        />
      )}
      <StickyButton
        onClick={start}
        disabled={saving}
        error={error}
        note={firstDay && whatItAdds(programme, firstDay, athleteIds.length)}
      >
        {saving ? "Adding..." : isStaff ? "Start" : "Add to my schedule"}
      </StickyButton>
    </div>
  );
}

// "4 sessions for 6 athletes, Mon 4 Jan to Thu 14 Jan."
function whatItAdds(programme: TrainingProgram, firstDay: string, athletes: number) {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const dates = programmeDates(programme, firstDay);
  const last = dates[dates.length - 1];
  const who = athletes > 0 ? ` for ${count(athletes, "athlete")}` : "";
  const until = last === dates[0] ? "" : ` to ${shortDateLabel(last)}`;
  return `${count(dates.length, "session")}${who}, ${shortDateLabel(dates[0])}${until}.`;
}
