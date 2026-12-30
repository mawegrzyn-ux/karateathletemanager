import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { ApiError, useApi } from "../../hooks/useApi";
import { useSessionSaves, type ItemFields } from "../../hooks/useSessionSaves";
import { useScheduleLists } from "../../hooks/useScheduleLists";
import { useAuth } from "../../context/AuthContext";
import {
  EventForm,
  StickyButton,
  newEvent,
  usualClubId,
  type NewEvent,
} from "../../components/AddToSchedule";
import { ExerciseList } from "../../components/ExerciseList";
import { MoreOptions } from "../../components/FormSection";
import { Icon, inkOn } from "../../components/Icon";
import { LabelField } from "../../components/LabelField";
import {
  Spinner,
  Drawer,
  AddButton,
  DeleteButton,
  Field,
  RichTextField,
  Toast,
  Badge,
  SwipeableRow,
  TypeIcon,
} from "../../components/ui";
import { ListStatus, LoadFailed } from "../../components/ListStatus";
import { readExercise } from "../../utils/exercises";
import {
  itemSummary,
  moduleIcon,
  moduleIconUrl,
  type TrainingModule,
  type TrainingModuleItem,
} from "../../components/TrainingModuleView";
import TrainingProgrammesTab from "./TrainingProgrammes";

// Filter/group choices survive a refresh (unlike the search box, which
// resets) - a coach filtering down to their own club's types shouldn't
// have to redo it every time they come back to this page.
const FILTERS_STORAGE_KEY = "trainingModulesFilters";

function loadStoredFilters(): {
  typeFilters: number[];
  showArchived: boolean;
  groupByType: boolean;
} {
  try {
    const raw = localStorage.getItem(FILTERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      typeFilters: Array.isArray(parsed.typeFilters) ? parsed.typeFilters : [],
      showArchived: !!parsed.showArchived,
      groupByType: !!parsed.groupByType,
    };
  } catch {
    return { typeFilters: [], showArchived: false, groupByType: false };
  }
}

interface TrainingModuleType {
  id: number;
  name: string;
  icon: string | null;
  icon_url: string | null;
  bg_color: string;
}

// Matches the funnel icon used for Schedule's own type-filter drawer, so
// the two look like the same affordance even though each page keeps its
// own small, single-use icon rather than sharing a component.
function FilterIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden
    >
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

type Session = Pick<
  TrainingModule,
  "title" | "explanation" | "type_id" | "icon" | "items"
>;
const NEW_SESSION: Session = {
  title: "",
  explanation: null,
  type_id: null,
  icon: null,
  items: [],
};

let lastNewId = 0;

// A new session is saved whole, with one button.
function NewSession({
  types,
  sessions,
  onCreated,
  onError,
}: {
  types: TrainingModuleType[];
  sessions: TrainingModule[];
  onCreated: (session: TrainingModule) => void;
  onError: (message: string) => void;
}) {
  const api = useApi();
  const [session, setSession] = useState(NEW_SESSION);
  const [typing, setTyping] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function change(fields: Partial<Session>) {
    setError(null);
    setSession((prev) => ({ ...prev, ...fields }));
  }
  const setItems = (next: (items: TrainingModuleItem[]) => TrainingModuleItem[]) =>
    setSession((prev) => ({ ...prev, items: next(prev.items) }));

  async function create() {
    if (!session.title.trim()) {
      setError("Give it a title.");
      return;
    }
    // Also what still stands in the box.
    const left = typing.trim() ? [readExercise(typing)] : [];
    setSaving(true);
    try {
      const { module } = await api.post<{ module: TrainingModule }>(
        "/training-modules",
        { ...session, items: [...session.items, ...left] }
      );
      onCreated(module);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Title
        value={session.title}
        onChange={(e) => change({ title: e.target.value })}
      />
      <ExerciseList
        items={session.items}
        sessions={sessions}
        typing={typing}
        onTyping={setTyping}
        onAdd={(added) =>
          setItems((items) => [
            ...items,
            ...added.map((item) => ({ ...item, id: --lastNewId, position: 0 })),
          ])
        }
        onChange={(id, fields) =>
          setItems((items) =>
            items.map((it) => (it.id === id ? { ...it, ...fields } : it))
          )
        }
        onRemove={(id) => setItems((items) => items.filter((it) => it.id !== id))}
        onOrder={(ids) =>
          setItems((items) => [...items].sort(byIds(ids)))
        }
        onError={onError}
      />
      <SeldomNeeded session={session} types={types} saved={false} onChange={change} />
      <StickyButton onClick={create} disabled={saving} error={error}>
        {saving ? "Saving..." : "Save session plan"}
      </StickyButton>
    </div>
  );
}

const byIds = (ids: number[]) => (a: { id: number }, b: { id: number }) =>
  ids.indexOf(a.id) - ids.indexOf(b.id);

// One that exists saves each change as it is made.
function EditSession({
  session,
  types,
  sessions,
  saves,
  onSchedule,
  onDelete,
  onError,
}: {
  session: TrainingModule;
  types: TrainingModuleType[];
  sessions: TrainingModule[];
  saves: ReturnType<typeof useSessionSaves>;
  onSchedule: () => void;
  onDelete: () => void;
  onError: (message: string) => void;
}) {
  const [typing, setTyping] = useState("");
  // As it is by the time that something is done: an upload can end when the
  // coach is already busy with something else.
  const now = useRef({ session, typing });
  now.current = { session, typing };

  function addItems(added: ItemFields[]) {
    for (const item of added) saves.addItem(session.id, --lastNewId, item);
  }

  function changeItem(id: number, change: Partial<ItemFields>) {
    const item = now.current.session.items.find((it) => it.id === id);
    if (!item) return; // it was removed
    const changed = Object.entries(change).filter(
      ([field, value]) => value !== item[field as keyof ItemFields]
    );
    if (changed.length > 0) {
      saves.saveItem(session.id, id, Object.fromEntries(changed));
    }
  }

  // Someone who closes this has added what they wrote.
  useEffect(
    () => () => {
      const { typing } = now.current;
      if (typing.trim()) addItems([readExercise(typing)]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return (
    <div className="flex flex-col gap-4">
      <Title
        defaultValue={session.title}
        onBlur={(e) => {
          if (!e.target.value.trim()) {
            e.target.value = session.title;
            onError("Title is required");
          } else if (e.target.value !== session.title) {
            saves.saveFields(session.id, { title: e.target.value });
          }
        }}
      />
      <ExerciseList
        items={session.items}
        sessions={sessions.filter((s) => s.id !== session.id)}
        typing={typing}
        onTyping={setTyping}
        onAdd={addItems}
        onChange={changeItem}
        onRemove={(id) => saves.removeItem(session.id, id)}
        onOrder={(ids) => saves.orderItems(session.id, ids)}
        onError={onError}
      />
      <SeldomNeeded
        session={session}
        types={types}
        saved
        onChange={(fields) => saves.saveFields(session.id, fields)}
      />
      <DeleteButton onClick={onDelete} itemLabel={session.title} />
      {!session.archived && (
        <StickyButton onClick={onSchedule}>Add to schedule</StickyButton>
      )}
    </div>
  );
}

function Title(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label="Title">
      <input
        maxLength={200}
        {...props}
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
    </Field>
  );
}

function SeldomNeeded({
  session,
  types,
  saved,
  onChange,
}: {
  session: Session;
  types: TrainingModuleType[];
  saved: boolean;
  onChange: (fields: Partial<Session>) => void;
}) {
  return (
    <MoreOptions startOpen={!!session.explanation}>
      <RichTextField
        label="Explanation"
        value={session.explanation}
        onChange={(html) => onChange({ explanation: html || null })}
      />
      <LabelField
        labels={types}
        value={session.type_id}
        onChange={(type_id) => onChange({ type_id })}
        saved={saved}
      />
      <Field label="Icon">
        <input
          defaultValue={session.icon ?? ""}
          onBlur={(e) => {
            const icon = e.target.value.trim() || null;
            if (icon !== session.icon) onChange({ icon });
          }}
          placeholder={types.find((t) => t.id === session.type_id)?.icon ?? undefined}
          className="min-h-[44px] w-24 rounded-xl border border-stone-300 px-3"
        />
      </Field>
    </MoreOptions>
  );
}

// The same form as on the schedule, for one of the club's trainings with this
// session in it.
function ScheduleSession({
  session,
  onAdded,
}: {
  session: TrainingModule;
  onAdded: () => void;
}) {
  const { user } = useAuth();
  const { lists, load } = useScheduleLists(true);
  const [changed, setChanged] = useState<NewEvent | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(), []);

  if (lists.failed) return <LoadFailed what="types and athletes" onRetry={load} />;
  if (lists.loading) return <Spinner />;
  // Until something is changed, it's filled in from what has loaded by then.
  const event = changed ?? {
    ...newEvent("training", usualClubId(lists, !!user?.is_admin), lists, {
      training_module_id: session.id,
    }),
    title: session.title,
  };
  return (
    <EventForm
      event={event}
      onChange={setChanged}
      lists={lists}
      isStaff
      onAdded={onAdded}
    />
  );
}

export default function TrainingModules({
  defaultTab = "sessions",
}: {
  defaultTab?: "sessions" | "programmes";
}) {
  const api = useApi();
  const { user } = useAuth();
  const canEdit = !!user?.is_admin || user?.role === "coach";
  // A plain athlete/referee viewer has no edit rights over Training
  // Sessions at all (see trainingModules.js's authorize("coach") write
  // routes) - rather than showing them a Session plans tab that's entirely
  // read-only with nothing they can act on, they land straight on
  // Programmes (the tab they actually have an action to take in - "add to
  // my calendar") with no tab switcher to choose from.
  const [tab, setTab] = useState<"sessions" | "programmes">(
    canEdit ? defaultTab : "programmes"
  );
  const [modules, setModules] = useState<TrainingModule[] | null>(null);
  const [types, setTypes] = useState<TrainingModuleType[]>([]);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilters, setTypeFilters] = useState<Set<number>>(
    () => new Set(loadStoredFilters().typeFilters)
  );
  const [showArchived, setShowArchived] = useState(() => loadStoredFilters().showArchived);
  const [groupByType, setGroupByType] = useState(() => loadStoredFilters().groupByType);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  // The id of the session that is open.
  const [drawer, setDrawer] = useState<"closed" | "create" | number>("closed");
  const [toast, setToast] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState<TrainingModule | null>(null);

  const saves = useSessionSaves(setModules, showError);

  useEffect(() => {
    load();
    api
      .get<{ types: TrainingModuleType[] }>("/training-module-types")
      .then((res) => setTypes(res.types))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({
        typeFilters: [...typeFilters],
        showArchived,
        groupByType,
      })
    );
  }, [typeFilters, showArchived, groupByType]);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  }

  function showError(err: unknown) {
    showToast(err instanceof ApiError ? err.message : "Something went wrong");
  }

  function load() {
    setFailed(false);
    api
      .get<{ modules: TrainingModule[] }>("/training-modules")
      .then((res) => setModules(res.modules))
      .catch(() => setFailed(true));
  }

  function handleCreated(created: TrainingModule) {
    setModules((prev) => (prev ? [...prev, created] : [created]));
    setDrawer("closed");
  }

  async function deleteModule(id: number) {
    try {
      await api.del(`/training-modules/${id}`);
      setModules((prev) => (prev ? prev.filter((m) => m.id !== id) : prev));
      setDrawer("closed");
    } catch (err) {
      showError(err);
    }
  }

  // Shared by every branch below (loading/error/sessions/programmes) so
  // switching tabs is always available, even while the Session plans list is
  // still loading or failed to load - a broken Session plans fetch shouldn't
  // strand someone who only wanted Programmes.
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold tracking-tight">
        {canEdit ? "Training" : "Training programmes"}
      </h1>
      {canEdit && (
        <div className="flex rounded-full bg-stone-100 p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => setTab("sessions")}
            className={`rounded-full px-3 py-1 ${
              tab === "sessions" ? "bg-white shadow-card" : "text-stone-600"
            }`}
          >
            Session plans
          </button>
          <button
            type="button"
            onClick={() => setTab("programmes")}
            className={`rounded-full px-3 py-1 ${
              tab === "programmes" ? "bg-white shadow-card" : "text-stone-600"
            }`}
          >
            Programmes
          </button>
        </div>
      )}
    </div>
  );

  if (tab === "programmes") {
    return (
      <div className="flex flex-col gap-3 p-4">
        {header}
        <TrainingProgrammesTab />
      </div>
    );
  }

  const editing = modules?.find((m) => m.id === drawer) ?? null;
  const filtered = (modules ?? []).filter((m) => {
    const matchesQuery = m.title
      .toLowerCase()
      .includes(query.trim().toLowerCase());
    const matchesType = typeFilters.size === 0 || (m.type_id != null && typeFilters.has(m.type_id));
    const matchesArchived = showArchived || !m.archived;
    return matchesQuery && matchesType && matchesArchived;
  });

  // Labels are for those who use them: a filter only offers what is in use.
  const labels = types.filter(
    (t) => typeFilters.has(t.id) || modules?.some((m) => m.type_id === t.id)
  );

  // "Group by label" is a display option, not a filter, so it's kept out
  // of activeFilterCount below - it doesn't change which modules show up,
  // only how they're arranged.
  const activeFilterCount = typeFilters.size + (showArchived ? 1 : 0);

  function toggleTypeFilter(id: number) {
    setTypeFilters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const groupedModules = groupByType
    ? (() => {
        const map = new Map<
          string,
          {
            key: string;
            label: string;
            icon: string | null;
            iconUrl: string | null;
            modules: TrainingModule[];
          }
        >();
        for (const m of filtered) {
          const key = m.type_id != null ? String(m.type_id) : "none";
          if (!map.has(key)) {
            map.set(key, {
              key,
              label: m.type_name ?? "No label",
              icon: m.type_icon,
              iconUrl: m.type_icon_url,
              modules: [],
            });
          }
          map.get(key)!.modules.push(m);
        }
        return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
      })()
    : null;

  // When grouped by type, the section header already carries the type's
  // icon - repeating it on every row underneath would be redundant, so
  // the icon segment only shows in the flat (ungrouped) list.
  function ModuleRow({ m, showIcon }: { m: TrainingModule; showIcon: boolean }) {
    // Archived is a status of the tile itself, independent of the type
    // icon it's showing (or not), so it tints the content area rather
    // than the icon segment - keeps "this type" and "this status" as two
    // separate visual signals instead of conflating them into one color.
    const content = (
      <div
        className={`relative flex min-h-[44px] flex-1 flex-col items-start gap-1 py-3 ${
          m.archived ? "bg-stone-100" : "bg-white"
        } ${showIcon ? "-ml-3 rounded-sm pl-5 pr-4" : "rounded-2xl px-4"}`}
      >
        <span className="pr-10 font-medium">{m.title}</span>
        <div className="flex flex-wrap items-center gap-2">
          {m.type_name && <Badge>{m.type_name}</Badge>}
          {m.archived && <Badge>Archived</Badge>}
        </div>
        {m.items.length > 0 && (
          <span className="line-clamp-2 pr-10 text-sm text-stone-600">
            {m.items.map(itemSummary).join(", ")}
          </span>
        )}
        <button
          onClick={() => setDrawer(m.id)}
          aria-current={editing?.id === m.id}
          aria-label={`Open ${m.title}`}
          className="absolute inset-0 text-left"
        />
        {m.archived ? (
          <div
            aria-hidden
            className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center text-stone-600"
          >
            <Icon name="box" size={20} />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setScheduling(m)}
            aria-label={`Add ${m.title} to schedule`}
            className="absolute right-0 top-0 z-10 flex h-12 w-12 items-center justify-center text-red-700"
          >
            <Icon name="calendar" size={22} />
          </button>
        )}
      </div>
    );

    const rowBody = !showIcon ? (
      <div className="overflow-hidden rounded-2xl shadow-card">{content}</div>
    ) : (
      <div className="isolate flex overflow-hidden rounded-2xl shadow-card">
        {/* Same angled chevron cut as Schedule's own icon-capped rows
            (clip-path, drop-shadow, tucked under the content via -ml-3
            above), colored by the module's type. */}
        <div
          aria-hidden
          className="relative z-10 flex w-12 shrink-0 items-center justify-center text-xl"
          style={{
            backgroundColor: m.type_bg_color ?? "#78716c",
            color: inkOn(m.type_bg_color ?? "#78716c"),
            clipPath: "polygon(0 0, 100% 0, 78% 100%, 0 100%)",
            filter: "drop-shadow(0 2px 2px rgba(28,25,23,0.35))",
          }}
        >
          <TypeIcon icon={moduleIcon(m) ?? "🏋️"} iconUrl={moduleIconUrl(m)} size={20} />
        </div>
        {content}
      </div>
    );

    // Swipe left as a shortcut for the button that adds it to the schedule.
    // Swipe right, all the way, to archive or unarchive: the only way to, and
    // a deliberate one, but nothing is lost, so it doesn't ask. The box in the
    // corner of an archived row only says that it is.
    return (
      <SwipeableRow
        leftOptions={[{ label: "📅 Schedule", onTrigger: () => setScheduling(m) }]}
        deepRightAction={{
          label: m.archived ? "📤 Unarchive" : "📦 Archive",
          onTrigger: () => saves.saveFields(m.id, { archived: !m.archived }),
        }}
        className="rounded-2xl"
      >
        {rowBody}
      </SwipeableRow>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      {header}
      <div className="flex items-center justify-end">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterDrawerOpen(true)}
            aria-label="Filter"
            className="relative flex min-h-[44px] min-w-[44px] items-center justify-center text-stone-600"
          >
            <FilterIcon />
            {activeFilterCount > 0 && (
              <span className="absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-xs font-semibold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
          <AddButton onClick={() => setDrawer("create")} />
        </div>
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search session plans..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-4">
        <ListStatus
          what="session plans"
          loading={!modules}
          failed={failed}
          onRetry={load}
          shown={filtered.length}
          query={query}
          filtered={typeFilters.size > 0}
          onClear={() => {
            setQuery("");
            setTypeFilters(new Set());
          }}
          canAdd
        />
        {groupedModules
          ? groupedModules.map((group) => (
              <div key={group.key} className="flex flex-col gap-2">
                {/* Same tag + classes as Schedule's own date-group
                    headers, so the global h2 rule (Oswald, uppercase,
                    tracked) gives both an identical look. */}
                <h2 className="flex items-center gap-1 px-1 text-sm font-semibold text-stone-600">
                  {(group.icon || group.iconUrl) && (
                    <span aria-hidden>
                      <TypeIcon icon={group.icon} iconUrl={group.iconUrl} size={14} />
                    </span>
                  )}
                  {group.label}
                </h2>
                {group.modules.map((m) => (
                  <ModuleRow key={m.id} m={m} showIcon={false} />
                ))}
              </div>
            ))
          : filtered.map((m) => <ModuleRow key={m.id} m={m} showIcon />)}
      </div>

      <Drawer
        open={filterDrawerOpen}
        onClose={() => setFilterDrawerOpen(false)}
        title="Filter session plans"
      >
        <div className="flex flex-col gap-4">
          <label className="flex min-h-[44px] items-center gap-2 rounded-xl bg-stone-50 px-3 text-sm font-medium text-stone-900">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
          {(labels.length > 0 || groupByType) && (
            <label className="flex min-h-[44px] items-center gap-2 rounded-xl bg-stone-50 px-3 text-sm font-medium text-stone-900">
              <input
                type="checkbox"
                checked={groupByType}
                onChange={(e) => setGroupByType(e.target.checked)}
              />
              Group by label
            </label>
          )}
          {typeFilters.size > 0 && (
            <button
              type="button"
              onClick={() => setTypeFilters(new Set())}
              className="min-h-[44px] rounded-xl border border-stone-300 font-medium text-stone-900"
            >
              Clear label filters
            </button>
          )}
          <div className="grid grid-cols-2 gap-3">
            {labels.map((t) => {
              const selected = typeFilters.has(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggleTypeFilter(t.id)}
                  className={`flex items-center gap-2 rounded-2xl p-3 text-left shadow-card ${
                    selected ? "" : "bg-white"
                  }`}
                  style={
                    selected
                      ? { backgroundColor: t.bg_color, color: inkOn(t.bg_color) }
                      : undefined
                  }
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-lg"
                    style={
                      selected
                        ? { backgroundColor: "rgba(255,255,255,0.2)" }
                        : undefined
                    }
                  >
                    <TypeIcon icon={t.icon ?? "🏷"} iconUrl={t.icon_url} size={20} />
                  </span>
                  <span className="text-sm font-semibold">{t.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Drawer>

      <Drawer
        open={drawer === "create"}
        onClose={() => setDrawer("closed")}
        title="New session plan"
      >
        {drawer === "create" && (
          <NewSession
            types={types}
            sessions={modules ?? []}
            onCreated={handleCreated}
            onError={showToast}
          />
        )}
      </Drawer>

      <Drawer
        open={editing !== null}
        of={editing?.id}
        onClose={() => setDrawer("closed")}
        title={editing?.title ?? ""}
      >
        {editing && (
          <EditSession
            key={editing.id}
            session={editing}
            types={types}
            sessions={modules ?? []}
            saves={saves}
            onSchedule={() => {
              setDrawer("closed");
              setScheduling(editing);
            }}
            onDelete={() => deleteModule(editing.id)}
            onError={showToast}
          />
        )}
      </Drawer>

      <Drawer
        open={scheduling !== null}
        onClose={() => setScheduling(null)}
        title="Add to schedule"
      >
        {scheduling && (
          <ScheduleSession
            key={scheduling.id}
            session={scheduling}
            onAdded={() => {
              setScheduling(null);
              showToast("It's on the schedule.");
            }}
          />
        )}
      </Drawer>

      {toast && <Toast message={toast} />}
    </div>
  );
}
