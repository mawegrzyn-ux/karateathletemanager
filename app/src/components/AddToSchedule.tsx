import { useState, type ReactNode } from "react";
import { useAuth } from "../context/AuthContext";
import { ApiError, useApi } from "../hooks/useApi";
import type {
  AthleteGroup,
  Kata,
  RecentEvent,
  ScheduleLists,
  Venue,
} from "../hooks/useScheduleLists";
import {
  addDaysStr,
  addMinutes,
  minutesBetween,
  todayStr,
} from "../utils/dates";
import {
  DAY_NAMES,
  WEEK,
  repeatRequest,
  weekdayOf,
  weekdaysOf,
  type Repeat,
  type RepeatRule,
} from "../utils/repeat";
import { typesToChooseFrom, type EventTypeRow } from "../utils/scheduleTypes";
import type { TrainingModule } from "./TrainingModuleView";
import { MoreOptions } from "./FormSection";
import { Icon, inkOn } from "./Icon";
import { LoadFailed } from "./ListStatus";
import { Picker } from "./Picker";
import { RepeatField, repeatProblem } from "./RepeatField";
import { Field, Spinner, TypeIcon } from "./ui";
import {
  WhenField,
  lasting,
  nextHalfHour,
  type When,
} from "./WhenField";
import { WhoField } from "./WhoField";

export interface NewEvent {
  event_type: string;
  club_id: number | null;
  title: string;
  icon: string;
  training_module_id: number | null;
  kata_id: number | null;
  when: When;
  repeat: Repeat | null;
  venue_id: number | null;
  location: string;
  notes: string;
  athlete_ids: number[];
}

// These take place somewhere else every time, or nowhere.
const NO_USUAL_PLACE = [
  "competition",
  "travel",
  "time_off",
  "seminar",
  "training_camp",
  "rest",
  "kata_performance",
];
const ALL_DAY = ["time_off", "rest"];

export function kataLabel(k: Kata) {
  const label = k.wkf_number != null ? `${k.wkf_number}. ${k.name}` : k.name;
  return k.style ? `${label} (${k.style})` : label;
}

export function venueLabel(v: Venue) {
  return v.club_name ? `${v.name} (${v.club_name})` : v.name;
}

// What it's called until somebody types a name.
function usualTitle(event: NewEvent, lists: ScheduleLists) {
  return (
    lists.modules.find((m) => m.id === event.training_module_id)?.title ??
    lists.katas.find((k) => k.id === event.kata_id)?.name ??
    lists.types.find((t) => t.key === event.event_type && t.club_id === event.club_id)
      ?.label ??
    lists.types.find((t) => t.key === event.event_type)?.label ??
    ""
  );
}

// A new one with what is usually right filled in: as long as the last one of
// its type, at the place that was at, or in the club's hall if it has one. Who
// it's for stays empty, because a wrong guess lands on people's schedules.
export function newEvent(
  type: string,
  clubId: number | null,
  lists: ScheduleLists,
  { day = "", training_module_id = null as number | null } = {}
): NewEvent {
  const last = lists.recent.find((e) => e.event_type === type && e.club_id === clubId);
  const minutes =
    last?.start_time && last.end_time && last.start_date === last.end_date
      ? minutesBetween(last.start_date, last.start_time, last.end_date, last.end_time)
      : 60;
  let when = nextHalfHour(minutes || 60);
  if (day) when = lasting(day, when.start_time, minutes || 60);
  if (ALL_DAY.includes(type)) {
    when = { ...when, end_date: when.start_date, start_time: "", end_time: "" };
  }

  const halls = lists.venues.filter((v) => clubId != null && v.club_id === clubId);
  const hasPlace = !NO_USUAL_PLACE.includes(type);
  const event: NewEvent = {
    event_type: type,
    club_id: clubId,
    title: "",
    icon: "",
    training_module_id,
    kata_id: null,
    when,
    repeat: null,
    venue_id: null,
    location: "",
    notes: "",
    athlete_ids: [],
  };
  if (hasPlace && last && (last.venue_id != null || last.location)) {
    event.venue_id = last.venue_id;
    event.location = last.location ?? "";
  } else if (hasPlace && halls.length === 1) {
    event.venue_id = halls[0].id;
  }
  return { ...event, title: usualTitle(event, lists) };
}

const ownClubs = (lists: ScheduleLists, isAdmin: boolean) =>
  lists.clubs.filter((c) => c.is_mine || isAdmin);

// The one they added something for last.
export function usualClubId(lists: ScheduleLists, isAdmin: boolean) {
  const clubs = ownClubs(lists, isAdmin);
  return (clubs.find((c) => c.id === lists.recent[0]?.club_id) ?? clubs[0])?.id ?? null;
}

type Copied = Omit<RecentEvent, "id" | "repeat_rule" | "last_date">;

export function whenOf(
  event: Pick<Copied, "start_date" | "end_date" | "start_time" | "end_time" | "daily_times">
): When {
  const start_time = event.start_time?.slice(0, 5) ?? "";
  return {
    start_date: event.start_date,
    end_date: event.end_date,
    start_time,
    end_time: event.end_time?.slice(0, 5) ?? start_time,
    daily_times: event.daily_times,
  };
}

// The same thing on the same day.
export function copyOf(event: Copied): NewEvent {
  return {
    event_type: event.event_type,
    club_id: event.club_id,
    title: event.title,
    icon: event.icon ?? "",
    training_module_id: event.training_module_id,
    kata_id: event.kata_id,
    when: whenOf(event),
    repeat: null,
    venue_id: event.venue_id,
    location: event.location ?? "",
    notes: event.notes ?? "",
    athlete_ids: event.athlete_ids,
  };
}

// The same thing again: on the first such day that is still to come, after the
// last of its series, and for those who can still be picked.
function again(event: RecentEvent, lists: ScheduleLists, isStaff: boolean): NewEvent {
  const copy = copyOf(event);
  const step = event.repeat_rule?.freq === "daily" ? 1 : 7;
  let start = addDaysStr(event.start_date, step);
  while (start < todayStr() || start <= event.last_date) start = addDaysStr(start, step);
  const days = minutesBetween(event.start_date, "00:00", event.end_date, "00:00");
  const end = addMinutes(start, "00:00", days);
  return {
    ...copy,
    when: { ...copy.when, start_date: start, end_date: end.date },
    repeat: event.repeat_rule && usualRule(event.repeat_rule, event.start_date),
    venue_id: lists.venues.some((v) => v.id === copy.venue_id) ? copy.venue_id : null,
    athlete_ids: isStaff
      ? copy.athlete_ids.filter((id) => lists.athletes.some((a) => a.id === id))
      : [],
  };
}

// "On Tuesdays" of something that started on a Tuesday means on the day it
// starts, whichever that will be this time.
function usualRule(rule: RepeatRule, start: string): Repeat {
  const own = rule.weekdays?.length === 1 && rule.weekdays[0] === weekdayOf(start);
  return own ? { ...rule, weekdays: undefined } : rule;
}

// First what it is, then one screen with the rest of it.
export function AddToSchedule<Saved>({
  lists,
  onRetry,
  isStaff,
  start,
  day,
  likelyClubId = null,
  onProgramme,
  onAdded,
}: {
  lists: ScheduleLists;
  onRetry: () => void;
  // Adds things for others, and not only for themselves.
  isStaff: boolean;
  // A copy to change, instead of starting with what it is.
  start: NewEvent | null;
  // The day that is on screen, for the date.
  day?: string;
  // Whose types an athlete gets to choose from.
  likelyClubId?: number | null;
  onProgramme: () => void;
  onAdded: (events: Saved[]) => void;
}) {
  const [event, setEvent] = useState(start);
  const [choosing, setChoosing] = useState(!start);

  if (lists.failed) return <LoadFailed what="types and athletes" onRetry={onRetry} />;
  if (lists.loading) {
    return (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );
  }
  if (!event || choosing) {
    return (
      <TypeChooser
        lists={lists}
        likelyClubId={likelyClubId}
        clubId={event?.club_id ?? null}
        onType={(type) => {
          const fresh = newEvent(type.key, type.club_id, lists, { day });
          // Coming back only to change the type keeps the rest.
          setEvent(event ? retyped(event, fresh, lists) : fresh);
          setChoosing(false);
        }}
        onAgain={(recent) => {
          setEvent(again(recent, lists, isStaff));
          setChoosing(false);
        }}
        onProgramme={onProgramme}
      />
    );
  }
  return (
    <EventForm<Saved>
      event={event}
      onChange={setEvent}
      lists={lists}
      isStaff={isStaff}
      onChangeType={() => setChoosing(true)}
      onAdded={onAdded}
    />
  );
}

function retyped(event: NewEvent, fresh: NewEvent, lists: ScheduleLists): NewEvent {
  const next = {
    ...event,
    event_type: fresh.event_type,
    club_id: fresh.club_id,
    training_module_id:
      fresh.event_type === "training" ? event.training_module_id : null,
    kata_id: fresh.event_type === "kata_performance" ? event.kata_id : null,
  };
  const untouched = ["", usualTitle(event, lists)].includes(event.title.trim());
  return untouched ? { ...next, title: usualTitle(next, lists) } : next;
}

function TypeChooser({
  lists,
  likelyClubId,
  clubId: startClubId,
  onType,
  onAgain,
  onProgramme,
}: {
  lists: ScheduleLists;
  likelyClubId: number | null;
  clubId: number | null;
  onType: (type: EventTypeRow) => void;
  onAgain: (event: RecentEvent) => void;
  onProgramme: () => void;
}) {
  const { user } = useAuth();
  const { recent } = lists;
  const clubs = ownClubs(lists, !!user?.is_admin);
  const [clubId, setClubId] = useState(
    startClubId ?? usualClubId(lists, !!user?.is_admin)
  );
  const [more, setMore] = useState(false);

  const types = typesToChooseFrom(lists.types, clubId, likelyClubId);
  // Training before the rest: it's what is added most.
  const byName = [...types].sort(
    (a, b) =>
      Number(b.key === "training") - Number(a.key === "training") ||
      a.label.localeCompare(b.label)
  );
  const first = byName.filter((t) => t.show_first);
  const rest = first.length > 0 ? byName.filter((t) => !t.show_first) : [];
  const shown = first.length > 0 ? first : byName;

  // The same class added again and again is one thing to choose.
  const last = recent
    .filter(
      (e, i) =>
        i === recent.findIndex((o) => o.title === e.title && o.event_type === e.event_type)
    )
    .slice(0, 2);

  return (
    <div className="flex flex-col gap-4">
      {last.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-stone-600">Again</span>
          <div className="flex flex-col divide-y divide-stone-200 rounded-xl border border-stone-300">
            {last.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => onAgain(e)}
                className="flex min-h-[56px] items-center justify-between gap-2 px-3 py-2 text-left"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium text-stone-900">{e.title}</span>
                  <span className="text-sm text-stone-600">{againHint(e, lists)}</span>
                </span>
                <Icon
                  name="chevron"
                  size={20}
                  className="shrink-0 -rotate-90 text-stone-600"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {clubs.length > 1 && (
        <Picker
          label="Club"
          what="clubs"
          single
          options={clubs}
          picked={clubId == null ? [] : [clubId]}
          onChange={([id]) => id != null && setClubId(id)}
        />
      )}

      <div className="flex flex-col gap-1">
        {last.length > 0 && (
          <span className="text-sm font-medium text-stone-600">New</span>
        )}
        <div className="grid grid-cols-2 gap-2 min-[360px]:gap-3">
          {shown.map((t) => (
            <TypeTile key={t.key} type={t} onClick={() => onType(t)} />
          ))}
          {rest.length > 0 && (
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="flex min-h-[64px] items-center justify-center gap-2 rounded-2xl border border-stone-300 px-3 font-semibold text-stone-900"
            >
              {more ? "Fewer types" : "More types"}
              <Icon
                name="chevron"
                size={20}
                className={`text-stone-600 ${more ? "rotate-180" : ""}`}
              />
            </button>
          )}
          {more &&
            rest.map((t) => (
              <TypeTile key={t.key} type={t} onClick={() => onType(t)} />
            ))}
        </div>
        {types.length === 0 && (
          <p className="py-2 text-stone-600">
            There are no schedule types yet. They come with a club.
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={onProgramme}
        className="flex min-h-[56px] items-center gap-3 border-t border-stone-200 pt-3 text-left"
      >
        <Icon name="clipboard" size={24} className="shrink-0 text-stone-600" />
        <span className="flex flex-1 flex-col">
          <span className="font-medium text-stone-900">Start a training programme</span>
          <span className="text-sm text-stone-600">Sessions on set days for some weeks</span>
        </span>
        <Icon name="chevron" size={20} className="shrink-0 -rotate-90 text-stone-600" />
      </button>
    </div>
  );
}

function TypeTile({ type, onClick }: { type: EventTypeRow; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[64px] items-center gap-1.5 rounded-2xl px-2 py-2 text-left shadow-card min-[360px]:gap-2 min-[360px]:px-3"
      style={{ backgroundColor: type.bg_color, color: inkOn(type.bg_color) }}
    >
      <TypeIcon icon={type.icon} iconUrl={type.icon_url} size={24} />
      <span className="min-w-0 break-words text-sm font-semibold leading-tight min-[360px]:text-base">
        {type.label}
      </span>
    </button>
  );
}

// "Tue 18:00 · Main hall · Juniors", to tell one class from another.
function againHint(event: RecentEvent, lists: ScheduleLists) {
  const days =
    event.repeat_rule?.freq === "weekly"
      ? weekdaysOf(event.repeat_rule, event.start_date)
      : [weekdayOf(event.start_date)];
  const when = [
    WEEK.filter((d) => days.includes(d)).map((d) => DAY_NAMES[d].slice(0, 3)).join(", "),
    event.start_time?.slice(0, 5),
  ];
  const place =
    lists.venues.find((v) => v.id === event.venue_id)?.name ?? event.location;
  return [when.filter(Boolean).join(" "), place, whoLabel(event.athlete_ids, lists)]
    .filter(Boolean)
    .join(" · ");
}

function whoLabel(ids: number[], lists: ScheduleLists) {
  if (ids.length === 0 || lists.athletes.length === 0) return "";
  const same = (g: AthleteGroup) =>
    g.athlete_ids.length === ids.length && g.athlete_ids.every((id) => ids.includes(id));
  const group = [...lists.squads, ...lists.groups].find(same);
  if (group) return group.name;
  return ids.length === 1 ? "1 athlete" : `${ids.length} athletes`;
}

export function EventForm<Saved>({
  event,
  onChange,
  lists,
  isStaff,
  onChangeType,
  onAdded,
}: {
  event: NewEvent;
  onChange: (event: NewEvent) => void;
  lists: ScheduleLists;
  isStaff: boolean;
  onChangeType?: () => void;
  onAdded: (events: Saved[]) => void;
}) {
  const api = useApi();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const type = lists.types.find(
    (t) => t.key === event.event_type && t.club_id === event.club_id
  ) ?? lists.types.find((t) => t.key === event.event_type);

  function change(patch: Partial<NewEvent>) {
    setError(null);
    const next = { ...event, ...patch };
    // The name follows what is picked until somebody types one.
    const untouched = ["", usualTitle(event, lists)].includes(event.title.trim());
    if (untouched && !("title" in patch)) next.title = usualTitle(next, lists);
    onChange(next);
  }

  async function save() {
    const problem =
      (!event.title.trim() && "Give it a title.") ||
      repeatProblem(event.repeat, event.when.start_date) ||
      (isStaff && event.athlete_ids.length === 0 && "Pick who it's for.");
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const { when, repeat, athlete_ids, ...rest } = event;
      const saved = await api.post<{ event?: Saved; events?: Saved[] }>("/events", {
        ...rest,
        ...when,
        title: event.title.trim(),
        icon: event.icon.trim() || null,
        location: event.location || null,
        notes: event.notes.trim() || null,
        start_time: when.start_time || null,
        end_time: when.end_time || null,
        athlete_ids: isStaff ? athlete_ids : undefined,
        repeat: repeat ? repeatRequest(repeat, when.start_date) : undefined,
      });
      onAdded(saved.events ?? (saved.event ? [saved.event] : []));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {type && (
        <div className="flex items-center gap-3">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
            style={{ backgroundColor: type.bg_color, color: inkOn(type.bg_color) }}
          >
            <TypeIcon icon={type.icon} iconUrl={type.icon_url} size={24} />
          </span>
          <span className="flex-1 font-semibold">{type.label}</span>
          {onChangeType && (
            <button
              type="button"
              onClick={onChangeType}
              className="-mr-2 min-h-[44px] px-2 font-medium text-red-700"
            >
              Change type
            </button>
          )}
        </div>
      )}

      <Field label="Title">
        <input
          value={event.title}
          maxLength={200}
          // Typing replaces a name that was filled in.
          onFocus={(e) =>
            event.title === usualTitle(event, lists) && e.target.select()
          }
          onChange={(e) => change({ title: e.target.value })}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        />
      </Field>

      {event.event_type === "training" && (
        <SessionPicker
          modules={lists.modules}
          id={event.training_module_id}
          onChange={(training_module_id) => change({ training_module_id })}
        />
      )}
      {event.event_type === "kata_performance" && (
        <KataPicker
          katas={lists.katas}
          id={event.kata_id}
          onChange={(kata_id) => change({ kata_id })}
        />
      )}

      <WhenField value={event.when} onChange={(when) => change({ when })} />
      <RepeatField
        start={event.when.start_date}
        value={event.repeat}
        onChange={(repeat) => change({ repeat })}
      />
      <WhereField
        venues={lists.venues}
        venueId={event.venue_id}
        location={event.location}
        onChange={change}
      />
      {isStaff && (
        <WhoField
          athletes={lists.athletes}
          groups={[...lists.squads, ...lists.groups]}
          ids={event.athlete_ids}
          onChange={(athlete_ids) => change({ athlete_ids })}
        />
      )}

      <MoreOptions startOpen={!!(event.notes || event.icon)}>
        <Field label="Notes">
          <textarea
            rows={3}
            value={event.notes}
            onChange={(e) => change({ notes: e.target.value })}
            className="rounded-xl border border-stone-300 px-3 py-2"
          />
        </Field>
        <Field label="Icon">
          <input
            value={event.icon}
            onChange={(e) => change({ icon: e.target.value })}
            placeholder={type?.icon}
            className="min-h-[44px] w-24 rounded-xl border border-stone-300 px-3"
          />
        </Field>
      </MoreOptions>

      <StickyButton onClick={save} disabled={saving} error={error}>
        {saving ? "Adding..." : "Add to schedule"}
      </StickyButton>
    </div>
  );
}

export function SessionPicker({
  modules,
  id,
  onChange,
}: {
  modules: TrainingModule[];
  id: number | null;
  onChange: (id: number | null) => unknown;
}) {
  return (
    <Picker
      label="Training session"
      what="training sessions"
      single
      options={modules
        .filter((m) => !m.archived || m.id === id)
        .map((m) => ({ id: m.id, name: m.title }))}
      picked={id == null ? [] : [id]}
      onChange={([picked = null]) => onChange(picked)}
    />
  );
}

export function KataPicker({
  katas,
  id,
  onChange,
}: {
  katas: Kata[];
  id: number | null;
  onChange: (id: number | null) => unknown;
}) {
  return (
    <Picker
      label="Kata"
      what="katas"
      single
      options={katas.map((k) => ({ id: k.id, name: kataLabel(k) }))}
      picked={id == null ? [] : [id]}
      onChange={([picked = null]) => onChange(picked)}
    />
  );
}

const TYPED = 0; // no venue has this id

// One place, saved or typed.
export function WhereField({
  venues,
  venueId,
  location,
  onChange,
}: {
  venues: Venue[];
  venueId: number | null;
  location: string;
  onChange: (place: { venue_id: number | null; location: string }) => unknown;
}) {
  const options = venues.map((v) => ({ id: v.id, name: venueLabel(v) }));
  if (location) options.unshift({ id: TYPED, name: location });
  return (
    <Picker
      label="Where"
      what="places"
      single
      orType
      options={options}
      picked={options.filter((o) => o.id === venueId || o.id === TYPED).map((o) => o.id)}
      onChange={([id], typed) => onChange({ venue_id: id || null, location: typed })}
    />
  );
}

// The one button of a form, always in reach under the thumb.
export function StickyButton({
  onClick,
  disabled,
  error,
  note,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  error?: string | null;
  // What it is about to do.
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-col gap-2 border-t border-stone-200 bg-white px-4 pb-4 pt-3">
      {note && <p className="text-sm text-stone-900">{note}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="min-h-[48px] rounded-full bg-red-600 font-medium text-white disabled:opacity-50"
      >
        {children}
      </button>
    </div>
  );
}
