import { useEffect, useState } from "react";
import { ApiError, useApi } from "../../hooks/useApi";
import { useAuth } from "../../context/AuthContext";
import { useScheduleLists } from "../../hooks/useScheduleLists";
import { StickyButton } from "../../components/AddToSchedule";
import { MoreOptions } from "../../components/FormSection";
import { Icon, typeOptionLabel } from "../../components/Icon";
import { Picker } from "../../components/Picker";
import { StartProgrammeDrawer, weeksLabel } from "../../components/StartProgramme";
import {
  Drawer,
  AddButton,
  DeleteButton,
  Field,
  Badge,
  Toast,
  TypeIcon,
} from "../../components/ui";
import { ListStatus } from "../../components/ListStatus";
import { shortDateLabel } from "../../utils/dates";
import {
  programmeProblem,
  type ProgramSession,
  type TrainingProgram,
} from "../../utils/programmes";
import { DAY_NAMES, WEEK } from "../../utils/repeat";

interface TrainingModuleType {
  id: number;
  name: string;
  icon: string | null;
}

interface TrainingModuleOption {
  id: number;
  title: string;
  icon: string | null;
  archived: boolean;
}

interface EnrollmentEvent {
  id: number;
  title: string;
  start_date: string;
  sequence_index: number;
}

interface Enrollment {
  id: number;
  training_program_id: number | null;
  athlete_id: number;
  start_date: string;
  program_title: string | null;
  events: EnrollmentEvent[];
}

type Fields = Pick<
  TrainingProgram,
  "title" | "explanation" | "type_id" | "icon" | "duration_weeks"
>;
type Draft = Fields & Pick<TrainingProgram, "sessions">;

const NEW_PROGRAMME: Draft = {
  title: "",
  explanation: null,
  type_id: null,
  icon: null,
  duration_weeks: 8,
  sessions: [],
};

const sessionName = (s: ProgramSession) => s.module_title ?? "(deleted session)";

// The week, one chip for each day. A tap on a day opens the sessions to pick
// for it; the days that have some are listed under the chips.
function WeekField({
  sessions,
  modules,
  onDay,
}: {
  sessions: ProgramSession[];
  modules: TrainingModuleOption[];
  // Saves all sessions of this day.
  onDay: (weekday: number, moduleIds: number[]) => unknown;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const of = (day: number) => sessions.filter((s) => s.weekday === day);
  const idsOf = (day: number) => of(day).flatMap((s) => s.training_module_id ?? []);

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-stone-900">Each week</span>
      <div className="grid grid-cols-7 gap-1">
        {WEEK.map((day) => {
          const on = of(day).length > 0;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={on}
              aria-label={DAY_NAMES[day]}
              onClick={() => setOpen(open === day ? null : day)}
              className={`min-h-[44px] rounded-xl border text-sm font-medium ${
                on ? "bg-green-50 text-green-800" : "text-stone-900"
              } ${
                open === day
                  ? "border-stone-900"
                  : on
                    ? "border-green-200"
                    : "border-stone-300"
              }`}
            >
              {DAY_NAMES[day].slice(0, 3)}
            </button>
          );
        })}
      </div>
      {sessions.length === 0 && open === null && (
        <p className="text-sm text-stone-600">Tap a day to pick what is trained on it.</p>
      )}
      {WEEK.map((day) =>
        day === open && modules.length === 0 ? (
          <p key={day} className="text-sm text-stone-600">
            There are no training sessions to pick yet. Add one under Sessions first.
          </p>
        ) : day === open ? (
          <Picker
            key={day}
            label={DAY_NAMES[day]}
            what="training sessions"
            startOpen
            options={modules
              .filter((m) => !m.archived || idsOf(day).includes(m.id))
              .map((m) => ({ id: m.id, name: m.title }))}
            picked={idsOf(day)}
            onChange={(ids) => onDay(day, ids)}
          />
        ) : (
          of(day).length > 0 && (
            <button
              key={day}
              type="button"
              aria-label={`${DAY_NAMES[day]}: ${of(day).map(sessionName).join(", ")}`}
              onClick={() => setOpen(day)}
              className="flex min-h-[44px] items-center gap-3 rounded-xl border border-stone-300 px-3 text-left"
            >
              <span className="w-8 shrink-0 text-stone-600">
                {DAY_NAMES[day].slice(0, 3)}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {of(day).map(sessionName).join(", ")}
              </span>
              <Icon name="chevron" size={20} className="shrink-0 text-stone-600" />
            </button>
          )
        )
      )}
    </div>
  );
}

// A new one and one that exists have the same form. Each change is passed on
// when its field is left.
function ProgrammeFields({
  programme,
  types,
  modules,
  onChange,
  onDay,
  onError,
}: {
  programme: Draft;
  types: TrainingModuleType[];
  modules: TrainingModuleOption[];
  onChange: (fields: Partial<Fields>) => void;
  onDay: (weekday: number, moduleIds: number[]) => unknown;
  onError: (message: string) => void;
}) {
  const { title, explanation, type_id, icon, duration_weeks, sessions } = programme;
  const problem = sessions.length > 0 && programmeProblem(programme);
  return (
    <>
      <Field label="Title">
        <input
          maxLength={200}
          defaultValue={title}
          onBlur={(e) => {
            if (!e.target.value.trim() && title) {
              e.target.value = title;
              onError("Title is required");
            } else if (e.target.value !== title) {
              onChange({ title: e.target.value });
            }
          }}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        />
      </Field>
      <WeekField sessions={sessions} modules={modules} onDay={onDay} />
      <Field label="For how many weeks">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={52}
          defaultValue={duration_weeks}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            const weeks = Number(e.target.value);
            if (!weeks || !e.target.validity.valid) {
              e.target.value = String(duration_weeks);
              onError("Choose between 1 and 52 weeks");
            } else if (weeks !== duration_weeks) {
              onChange({ duration_weeks: weeks });
            }
          }}
          className="min-h-[44px] w-24 rounded-xl border border-stone-300 px-3"
        />
      </Field>
      {problem && (
        <p role="alert" className="-mt-2 text-sm text-red-700">
          {problem}
        </p>
      )}
      <MoreOptions startOpen={!!explanation}>
        <Field label="Explanation">
          <textarea
            rows={3}
            defaultValue={explanation ?? ""}
            onBlur={(e) => {
              if (e.target.value !== (explanation ?? "")) {
                onChange({ explanation: e.target.value || null });
              }
            }}
            className="rounded-xl border border-stone-300 px-3 py-2"
          />
        </Field>
        <Field label="Type">
          <select
            value={type_id ?? ""}
            onChange={(e) => onChange({ type_id: Number(e.target.value) || null })}
            className="min-h-[44px] rounded-xl border border-stone-300 px-3"
          >
            <option value="">No type</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {typeOptionLabel(t.icon, t.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Icon">
          <input
            maxLength={8}
            defaultValue={icon ?? ""}
            onBlur={(e) => {
              const next = e.target.value.trim() || null;
              if (next !== icon) onChange({ icon: next });
            }}
            className="min-h-[44px] w-24 rounded-xl border border-stone-300 px-3"
          />
        </Field>
      </MoreOptions>
    </>
  );
}

// Saved whole, with one button.
function NewProgramme({
  types,
  modules,
  onCreated,
  onError,
}: {
  types: TrainingModuleType[];
  modules: TrainingModuleOption[];
  onCreated: (programme: TrainingProgram) => void;
  onError: (message: string) => void;
}) {
  const api = useApi();
  const [draft, setDraft] = useState(NEW_PROGRAMME);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The same as the server does for a programme that is saved.
  function setDay(weekday: number, moduleIds: number[]) {
    const added = moduleIds.map((id, position) => {
      const module = modules.find((m) => m.id === id);
      return {
        id: 0,
        weekday,
        position,
        training_module_id: id,
        module_title: module?.title ?? null,
        module_icon: module?.icon ?? null,
      };
    });
    setDraft((prev) => ({
      ...prev,
      sessions: [...prev.sessions.filter((s) => s.weekday !== weekday), ...added],
    }));
  }

  async function create() {
    if (!draft.title.trim()) {
      setError("Give it a title.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const { program } = await api.post<{ program: TrainingProgram }>(
        "/training-programs",
        draft
      );
      onCreated(program);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ProgrammeFields
        programme={draft}
        types={types}
        modules={modules}
        onChange={(fields) => {
          setError(null);
          setDraft((prev) => ({ ...prev, ...fields }));
        }}
        onDay={setDay}
        onError={onError}
      />
      <StickyButton onClick={create} disabled={saving} error={error}>
        {saving ? "Saving..." : "Save programme"}
      </StickyButton>
    </div>
  );
}

function StartButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[48px] shrink-0 rounded-full bg-red-600 font-medium text-white"
    >
      {children}
    </button>
  );
}

function EnrollmentDrawer({
  enrollment,
  onDeleted,
  onShifted,
}: {
  enrollment: Enrollment;
  onDeleted: () => void;
  onShifted: () => void;
}) {
  const api = useApi();
  const [anchorId, setAnchorId] = useState<number | null>(null);
  const [newDate, setNewDate] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  }

  async function shift() {
    if (!anchorId || !newDate) {
      showToast("Pick a session and a new date");
      return;
    }
    try {
      await api.patch(`/training-programs/enrollments/${enrollment.id}/shift`, {
        from_event_id: anchorId,
        new_start_date: newDate,
      });
      setAnchorId(null);
      setNewDate("");
      onShifted();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Something went wrong");
    }
  }

  async function remove() {
    try {
      await api.del(`/training-programs/enrollments/${enrollment.id}`);
      onDeleted();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Something went wrong");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-stone-600">
        Started {shortDateLabel(enrollment.start_date)}
      </p>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-stone-600">Sessions</span>
        {enrollment.events.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => setAnchorId(anchorId === e.id ? null : e.id)}
            className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-left ${
              anchorId === e.id
                ? "border-green-200 bg-green-50 text-green-800"
                : "border-stone-200 bg-white"
            }`}
          >
            <span>{e.title}</span>
            <span className="text-sm">{shortDateLabel(e.start_date)}</span>
          </button>
        ))}
      </div>

      {anchorId && (
        <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-3">
          <span className="text-sm font-medium text-stone-900">
            Move this session and all later ones to:
          </span>
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="min-h-[44px] rounded-xl border border-stone-300 px-3"
          />
          <button
            type="button"
            onClick={shift}
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white"
          >
            Move
          </button>
        </div>
      )}

      <DeleteButton
        onClick={remove}
        itemLabel={`${enrollment.program_title ?? "this programme"} from your schedule`}
        label="Remove from my schedule"
      />

      {toast && <Toast message={toast} />}
    </div>
  );
}

export default function TrainingProgrammesTab() {
  const api = useApi();
  const { user } = useAuth();
  const canEdit = !!user?.is_admin || user?.role === "coach";
  const canEnroll = user?.role === "athlete" && !!user?.athlete_id;

  const [programs, setPrograms] = useState<TrainingProgram[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [types, setTypes] = useState<TrainingModuleType[]>([]);
  const [modules, setModules] = useState<TrainingModuleOption[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [query, setQuery] = useState("");
  // The id of the programme that is open.
  const [drawer, setDrawer] = useState<"closed" | "create" | number>("closed");
  const [starting, setStarting] = useState<TrainingProgram | null>(null);
  const { lists, load: loadLists } = useScheduleLists(canEdit);
  const [openEnrollment, setOpenEnrollment] = useState<Enrollment | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  }

  function showError(err: unknown) {
    showToast(err instanceof ApiError ? err.message : "Something went wrong");
  }

  function loadPrograms() {
    setFailed(false);
    api
      .get<{ programs: TrainingProgram[] }>("/training-programs")
      .then((res) => setPrograms(res.programs))
      .catch(() => setFailed(true));
  }

  function loadEnrollments() {
    if (!user?.athlete_id) return;
    api
      .get<{ enrollments: Enrollment[] }>(`/training-programs/enrollments/${user.athlete_id}`)
      .then((res) => setEnrollments(res.enrollments))
      .catch(() => {});
  }

  useEffect(() => {
    loadPrograms();
    loadEnrollments();
    if (!canEdit) return;
    api
      .get<{ types: TrainingModuleType[] }>("/training-module-types")
      .then((res) => setTypes(res.types))
      .catch(() => {});
    api
      .get<{ modules: TrainingModuleOption[] }>("/training-modules")
      .then((res) => setModules(res.modules))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.athlete_id]);

  function change(id: number, fields: (p: TrainingProgram) => Partial<TrainingProgram>) {
    setPrograms(
      (prev) => prev && prev.map((p) => (p.id === id ? { ...p, ...fields(p) } : p))
    );
  }

  async function saveFields(id: number, fields: Partial<Fields>) {
    change(id, () => fields);
    try {
      const { program } = await api.patch<{ program: TrainingProgram }>(
        `/training-programs/${id}`,
        fields
      );
      change(id, () => ({ type_name: program.type_name }));
    } catch (err) {
      showError(err);
      loadPrograms();
    }
  }

  async function saveDay(id: number, weekday: number, training_module_ids: number[]) {
    try {
      const { program } = await api.put<{ program: TrainingProgram }>(
        `/training-programs/${id}/days/${weekday}`,
        { training_module_ids }
      );
      // Another day may be on its way, and this answer not know of it.
      change(id, ({ sessions }) => ({
        sessions: [
          ...sessions.filter((s) => s.weekday !== weekday),
          ...program.sessions.filter((s) => s.weekday === weekday),
        ],
      }));
    } catch (err) {
      showError(err);
    }
  }

  async function deleteProgram(id: number) {
    try {
      await api.del(`/training-programs/${id}`);
      setPrograms((prev) => prev && prev.filter((p) => p.id !== id));
      setDrawer("closed");
    } catch (err) {
      showError(err);
    }
  }

  function openStart(programme: TrainingProgram) {
    setDrawer("closed");
    setStarting(programme);
    loadLists();
  }

  const open = (programs ?? []).find((p) => p.id === drawer) ?? null;
  const filtered = (programs ?? []).filter((p) =>
    p.title.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex flex-col gap-3">
      {canEnroll && enrollments.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
            My programmes
          </span>
          {enrollments.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => setOpenEnrollment(e)}
              className="flex min-h-[44px] flex-col items-start gap-1 rounded-2xl bg-white p-4 text-left shadow-card"
            >
              <span className="font-medium">{e.program_title ?? "Training programme"}</span>
              <span className="text-sm text-stone-600">
                Started {shortDateLabel(e.start_date)}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between">
        <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
          Programmes
        </span>
        {canEdit && <AddButton onClick={() => setDrawer("create")} />}
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search training programmes..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-3">
        <ListStatus
          what="training programmes"
          loading={!programs}
          failed={failed}
          onRetry={loadPrograms}
          shown={filtered.length}
          query={query}
          onClear={() => setQuery("")}
          canAdd={canEdit}
        />
        {filtered.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setDrawer(p.id)}
            className="flex min-h-[44px] flex-col items-start gap-1 rounded-2xl bg-white p-4 text-left shadow-card"
          >
            <span className="flex items-center gap-2 font-medium">
              {p.icon && <TypeIcon icon={p.icon} size={20} />}
              {p.title}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {p.type_name && <Badge>{p.type_name}</Badge>}
              <Badge>{weeksLabel(p.duration_weeks)}</Badge>
            </div>
          </button>
        ))}
      </div>

      <Drawer
        open={drawer === "create"}
        onClose={() => setDrawer("closed")}
        title="New training programme"
      >
        {drawer === "create" && (
          <NewProgramme
            types={types}
            modules={modules}
            // Open from here on, with the button that starts it.
            onCreated={(programme) => {
              setPrograms((prev) => [...(prev ?? []), programme]);
              setDrawer(programme.id);
            }}
            onError={showToast}
          />
        )}
      </Drawer>

      <Drawer
        open={open !== null}
        onClose={() => setDrawer("closed")}
        title={open?.title ?? ""}
      >
        {open && canEdit && (
          <div key={open.id} className="flex flex-col gap-4">
            {open.sessions.length > 0 && (
              <StartButton onClick={() => openStart(open)}>
                Start for a group or athlete
              </StartButton>
            )}
            <ProgrammeFields
              programme={open}
              types={types}
              modules={modules}
              onChange={(fields) => saveFields(open.id, fields)}
              onDay={(weekday, ids) => saveDay(open.id, weekday, ids)}
              onError={showToast}
            />
            <DeleteButton onClick={() => deleteProgram(open.id)} itemLabel={open.title} />
          </div>
        )}
        {open && !canEdit && (
          <div className="flex flex-col gap-4">
            {canEnroll && open.sessions.length > 0 && (
              <StartButton onClick={() => openStart(open)}>Add to my schedule</StartButton>
            )}
            {open.explanation && <p className="text-stone-900">{open.explanation}</p>}
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium text-stone-900">
                Each week, for {weeksLabel(open.duration_weeks)}
              </span>
              {WEEK.map((day) => {
                const sessions = open.sessions.filter((s) => s.weekday === day);
                return (
                  sessions.length > 0 && (
                    <p key={day} className="flex gap-3">
                      <span className="w-8 shrink-0 text-stone-600">
                        {DAY_NAMES[day].slice(0, 3)}
                      </span>
                      {sessions.map(sessionName).join(", ")}
                    </p>
                  )
                );
              })}
            </div>
          </div>
        )}
      </Drawer>

      <StartProgrammeDrawer
        open={starting !== null}
        programme={starting}
        lists={lists}
        onRetry={() => loadLists()}
        isStaff={canEdit}
        onClose={() => setStarting(null)}
        onStarted={() => {
          setStarting(null);
          showToast(canEdit ? "It's on their schedule." : "It's on your schedule.");
          loadEnrollments();
        }}
      />

      <Drawer
        open={openEnrollment !== null}
        onClose={() => setOpenEnrollment(null)}
        title={openEnrollment?.program_title ?? "Training programme"}
      >
        {openEnrollment && (
          <EnrollmentDrawer
            enrollment={openEnrollment}
            onDeleted={() => {
              showToast("Removed from your schedule");
              setOpenEnrollment(null);
              loadEnrollments();
            }}
            onShifted={() => {
              showToast("Moved");
              loadEnrollments();
              api
                .get<{ enrollments: Enrollment[] }>(
                  `/training-programs/enrollments/${user?.athlete_id}`
                )
                .then((res) => {
                  const fresh = res.enrollments.find((e) => e.id === openEnrollment.id);
                  if (fresh) setOpenEnrollment(fresh);
                });
            }}
          />
        )}
      </Drawer>

      {toast && <Toast message={toast} />}
    </div>
  );
}
