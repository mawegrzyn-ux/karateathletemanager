import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { useApi } from "../hooks/useApi";
import type { ItemFields } from "../hooks/useSessionSaves";
import { MOST, newRest, readExercise, type Amounts } from "../utils/exercises";
import { ExerciseSearch } from "./ExerciseSearch";
import { ExpandingRow, FormSection } from "./FormSection";
import { Picker } from "./Picker";
import {
  formatDose,
  itemName,
  itemSummary,
  type TrainingModule,
  type TrainingModuleItem,
} from "./TrainingModuleView";
import { DeleteButton, Field, MediaField, RichTextField } from "./ui";

const LONG_PRESS_MS = 350;
const MOVE_CANCEL_PX = 10;

// Everything in a training session as one list: write a name and the amount
// ("Mae-geri 3 × 10"), press Enter, write the next. A tap opens a row for the
// rest of it: explanation, photo and video.
export function ExerciseList({
  items,
  sessions,
  typing,
  onTyping,
  onAdd,
  onChange,
  onRemove,
  onOrder,
  onError,
}: {
  items: TrainingModuleItem[];
  // Those to copy exercises from.
  sessions: TrainingModule[];
  // What stands in the box and isn't in the list yet.
  typing: string;
  onTyping: (text: string) => void;
  onAdd: (items: ItemFields[]) => void;
  onChange: (id: number, change: Partial<ItemFields>) => void;
  onRemove: (id: number) => void;
  onOrder: (ids: number[]) => void;
  onError: (message: string) => void;
}) {
  const api = useApi();
  const [openId, setOpenId] = useState<number | null>(null);
  const [copying, setCopying] = useState(false);
  const [searching, setSearching] = useState(false);
  const [canSearch, setCanSearch] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const { rows, moved, handle } = useDragging(
    items,
    // The one that is moved closes. Another stays as it is: closing that would
    // pull the list from under the finger.
    (id) => id === openId && setOpenId(null),
    onOrder
  );

  useEffect(() => {
    api
      .get<{ available: boolean }>("/exercise-search/available")
      .then((res) => setCanSearch(res.available))
      .catch(() => {}); // then without
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What was typed goes first, also when another button is tapped.
  function add(more: ItemFields[] = []) {
    const typed = typing.trim() ? [readExercise(typing)] : [];
    if (typed.length + more.length > 0) onAdd([...typed, ...more]);
    onTyping("");
  }

  const count = items.filter((it) => it.item_type === "exercise").length;
  const copyable = sessions.filter((s) => s.items.length > 0 && !s.archived);
  // Keeps the keyboard, and with it everything else, where it is.
  const keepFocus = { onMouseDown: (e: MouseEvent) => e.preventDefault() };

  return (
    <FormSection title="Exercises" count={count || undefined}>
      <div ref={rows} className="flex flex-col divide-y divide-stone-200">
        {items.map((item, i) => (
          <div key={item.id} {...moved(i)}>
            <ExpandingRow
              open={openId === item.id}
              onToggle={() => setOpenId(openId === item.id ? null : item.id)}
              lead={
                <span
                  role="button"
                  aria-label={`Drag to reorder ${itemSummary(item)}`}
                  {...handle(i)}
                  className="-ml-2 flex h-11 w-9 shrink-0 cursor-grab touch-none select-none items-center justify-center text-lg text-stone-600 active:cursor-grabbing"
                >
                  ⠿
                </span>
              }
              face={
                <>
                  <span className="min-w-0 break-words font-medium">
                    {itemName(item)}
                  </span>
                  <span className="shrink-0 pl-3 text-stone-600">
                    {formatDose(item)}
                  </span>
                </>
              }
            >
              <ItemFieldsForm
                item={item}
                onChange={(change) => onChange(item.id, change)}
                onError={onError}
              />
              <DeleteButton
                label="Remove"
                itemLabel={itemSummary(item)}
                onClick={() => onRemove(item.id)}
              />
            </ExpandingRow>
          </div>
        ))}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-stone-900">Add an exercise</span>
        <span className="flex overflow-hidden rounded-xl border border-stone-300">
          <input
            ref={box}
            value={typing}
            maxLength={200}
            enterKeyHint="enter"
            placeholder="Mae-geri 3 x 10"
            onChange={(e) => onTyping(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              add();
              // The next one is written in the same place.
              requestAnimationFrame(() =>
                box.current?.scrollIntoView({ block: "nearest" })
              );
            }}
            // Not under the button at the foot of the form.
            className="min-h-[48px] min-w-0 flex-1 scroll-mb-28 px-3 -outline-offset-2"
          />
          <button
            type="button"
            {...keepFocus}
            onClick={() => add()}
            disabled={!typing.trim()}
            className="px-4 font-medium text-red-700 disabled:text-stone-600"
          >
            Add
          </button>
        </span>
      </label>

      <div className="-mx-2 flex flex-wrap">
        <ListButton {...keepFocus} onClick={() => add([newRest()])}>
          + Rest
        </ListButton>
        {copyable.length > 0 && (
          <ListButton aria-expanded={copying} onClick={() => setCopying(!copying)}>
            Copy a session
          </ListButton>
        )}
        {canSearch && (
          <ListButton onClick={() => setSearching(true)}>Find an exercise</ListButton>
        )}
      </div>
      {copying && (
        <Picker
          label="Copy from"
          what="training sessions"
          single
          startOpen
          options={copyable.map((s) => ({ id: s.id, name: s.title }))}
          picked={[]}
          onChange={([id]) => {
            const from = copyable.find((s) => s.id === id);
            add(from?.items.map(({ id: _, position: __, ...fields }) => fields));
            setCopying(false);
          }}
        />
      )}
      <ExerciseSearch
        open={searching}
        startWith={typing.trim()}
        onClose={() => setSearching(false)}
        onFound={(exercise) => {
          onAdd([exercise]);
          onTyping("");
        }}
        onError={onError}
      />
    </FormSection>
  );
}

function ListButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className="min-h-[44px] px-2 pr-4 font-medium text-red-700"
    />
  );
}

// Moves a row to another place, after a long press on its handle: a swipe that
// starts there is somebody scrolling. The rows make room while it is on its
// way, and the new order counts when it is let go.
function useDragging(
  items: TrainingModuleItem[],
  onStart: (id: number) => void,
  onOrder: (ids: number[]) => void
) {
  const rows = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const [drag, setDrag] = useState<{
    from: number;
    to: number;
    by: number;
    start: number;
    middles: number[];
    height: number;
  } | null>(null);

  const cancelPress = () => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);

  function start(from: number, y: number) {
    flushSync(() => onStart(items[from].id));
    const boxes = [...rows.current!.children].map((row) => row.getBoundingClientRect());
    setDrag({
      from,
      to: from,
      by: 0,
      start: y,
      middles: boxes.map((box) => box.top + box.height / 2),
      height: boxes[from].height,
    });
  }

  // Past the middle of another row with its edge: it takes that one's place.
  function move(y: number) {
    if (!drag) return;
    const { from, middles, height } = drag;
    const by = y - drag.start;
    const middle = middles[from] + by;
    const above = middles.filter((m, i) => i < from && middle - height / 2 <= m);
    const below = middles.filter((m, i) => i > from && middle + height / 2 >= m);
    setDrag({ ...drag, by, to: from + below.length - above.length });
  }

  function drop() {
    if (drag && drag.from !== drag.to) {
      const ids = items.map((item) => item.id);
      ids.splice(drag.to, 0, ...ids.splice(drag.from, 1));
      onOrder(ids);
    }
    setDrag(null);
  }

  const handle = (i: number) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const { clientX: x, clientY: y } = e;
      cancelPress();
      press.current = { x, y, timer: window.setTimeout(() => start(i, y), LONG_PRESS_MS) };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (drag) return move(e.clientY);
      const from = press.current;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVE_CANCEL_PX) {
        cancelPress();
      }
    },
    onPointerUp: () => {
      cancelPress();
      drop();
    },
    onPointerCancel: () => {
      cancelPress();
      setDrag(null);
    },
  });

  function moved(i: number) {
    if (!drag) return {};
    const { from, to, by, height } = drag;
    if (i === from) {
      return {
        className: "relative z-10 rounded-xl bg-white shadow-lg",
        style: { transform: `translateY(${by}px)` },
      };
    }
    const shift = i > from && i <= to ? -height : i < from && i >= to ? height : 0;
    return {
      className: "transition-transform",
      style: { transform: `translateY(${shift}px)` },
    };
  }

  return { rows, moved, handle };
}

function ItemFieldsForm({
  item,
  onChange,
  onError,
}: {
  item: TrainingModuleItem;
  onChange: (change: Partial<ItemFields>) => void;
  onError: (message: string) => void;
}) {
  const explanation = (
    <RichTextField
      label="Explanation"
      value={item.explanation}
      onChange={(html) => onChange({ explanation: html || null })}
    />
  );
  if (item.item_type === "rest") {
    return (
      <>
        <div className="grid grid-cols-2 gap-2">
          <TimeBoxes
            seconds={item.duration_seconds}
            onChange={onChange}
            onError={onError}
          />
        </div>
        {item.explanation && explanation}
      </>
    );
  }
  return (
    <>
      <Field label="Name">
        <input
          maxLength={200}
          defaultValue={item.name ?? ""}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name) {
              onChange({ name });
            } else if (item.name) {
              onError("Give it a name.");
              e.target.value = item.name;
            }
          }}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        />
      </Field>
      <AmountFields item={item} onChange={onChange} onError={onError} />
      {explanation}
      <MediaField
        label="Video"
        kind="video"
        value={item.video_url ?? ""}
        onChange={(url) => onChange({ video_url: url || null })}
        onError={onError}
      />
      <MediaField
        label="Photo"
        kind="image"
        value={item.image_url ?? ""}
        onChange={(url) => onChange({ image_url: url || null })}
        onError={onError}
      />
    </>
  );
}

type Amount = keyof Amounts;
const MEASURES: { label: string; amount: Amount }[] = [
  { label: "Reps", amount: "reps" },
  { label: "Time", amount: "duration_seconds" },
  { label: "Distance", amount: "distance_meters" },
];

// How much of it to do: in how many sets, and what is counted in each. One that
// says more ("3 × 10 · 30 s") shows it all until something else is counted.
function AmountFields({
  item,
  onChange,
  onError,
}: {
  item: TrainingModuleItem;
  onChange: (change: Partial<ItemFields>) => void;
  onError: (message: string) => void;
}) {
  const [counted, setCounted] = useState<Amount[]>(() => {
    const inUse = MEASURES.map((m) => m.amount).filter((a) => item[a] != null);
    return inUse.length > 0 ? inUse : ["reps"];
  });
  // What it was, for someone who comes back to it.
  const before = useRef<Partial<Amounts>>({});

  function count(amount: Amount) {
    if (counted.length === 1 && counted[0] === amount) return;
    const change: Partial<Amounts> = {};
    for (const { amount: each } of MEASURES) {
      before.current[each] = item[each] ?? before.current[each] ?? null;
      change[each] = each === amount ? before.current[each] : null;
    }
    setCounted([amount]);
    onChange(change);
  }

  const boxes = counted.includes("duration_seconds") ? "grid-cols-3" : "grid-cols-2";
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-stone-900">Amount</span>
      <div className="grid grid-cols-3 gap-2">
        {MEASURES.map(({ label, amount }) => {
          const on = counted.includes(amount);
          return (
            <button
              key={amount}
              type="button"
              aria-pressed={on}
              onClick={() => count(amount)}
              className={`min-h-[44px] rounded-xl border text-sm font-medium ${
                on
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-stone-300 text-stone-900"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className={`grid gap-2 ${boxes}`}>
        <NumberBox
          label="Sets"
          value={item.sets}
          max={MOST.sets}
          onSave={(sets) => onChange({ sets })}
          onError={onError}
        />
        {counted.includes("reps") && (
          <NumberBox
            label="Reps"
            value={item.reps}
            max={MOST.reps}
            onSave={(reps) => onChange({ reps })}
            onError={onError}
          />
        )}
        {counted.includes("duration_seconds") && (
          <TimeBoxes
            seconds={item.duration_seconds}
            onChange={onChange}
            onError={onError}
          />
        )}
        {counted.includes("distance_meters") && (
          <NumberBox
            label="Metres"
            value={item.distance_meters}
            max={MOST.distance_meters}
            onSave={(distance_meters) => onChange({ distance_meters })}
            onError={onError}
          />
        )}
      </div>
    </div>
  );
}

// 90 seconds can be written as that, or as 1 minute and 30. Together they stay
// below the longest there is.
const MOST_SECONDS = 3600;
const MOST_MINUTES = (MOST.duration_seconds - MOST_SECONDS) / 60;

function TimeBoxes({
  seconds,
  onChange,
  onError,
}: {
  seconds: number | null;
  onChange: (change: Pick<ItemFields, "duration_seconds">) => void;
  onError: (message: string) => void;
}) {
  const time = useRef({
    minutes: seconds ? Math.floor(seconds / 60) : 0,
    seconds: seconds ? seconds % 60 : 0,
  });
  function save(part: Partial<typeof time.current>) {
    Object.assign(time.current, part);
    const total = time.current.minutes * 60 + time.current.seconds;
    onChange({ duration_seconds: total || null });
  }
  return (
    <>
      <NumberBox
        label="Minutes"
        value={time.current.minutes}
        min={0}
        max={MOST_MINUTES}
        onSave={(minutes) => save({ minutes: minutes ?? 0 })}
        onError={onError}
      />
      <NumberBox
        label="Seconds"
        value={time.current.seconds}
        min={0}
        max={MOST_SECONDS}
        onSave={(seconds) => save({ seconds: seconds ?? 0 })}
        onError={onError}
      />
    </>
  );
}

function NumberBox({
  label,
  value,
  min = 1,
  max,
  onSave,
  onError,
}: {
  label: string;
  value: number | null;
  min?: number;
  max: number;
  onSave: (value: number | null) => void;
  onError: (message: string) => void;
}) {
  const saved = useRef(value ? String(value) : "");
  return (
    <Field label={label}>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        defaultValue={saved.current}
        onBlur={(e) => {
          const { value: typed, validity } = e.target;
          if (typed === saved.current && !validity.badInput) return;
          if (validity.valid) {
            saved.current = typed;
            onSave(typed ? Number(typed) : null);
          } else {
            onError(`${label} must be a whole number between ${min} and ${max}`);
            e.target.value = saved.current;
          }
        }}
        className="min-h-[44px] w-full min-w-0 rounded-xl border border-stone-300 px-3"
      />
    </Field>
  );
}
