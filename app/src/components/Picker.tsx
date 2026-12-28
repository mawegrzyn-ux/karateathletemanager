import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useApi } from "../hooks/useApi";
import { useSavedList } from "../hooks/useSavedList";
import { useRows } from "./FormSection";
import { Icon } from "./Icon";
import { LoadFailed } from "./ListStatus";

export interface PickerOption {
  id: number;
  name: string;
  // Goes before the name, like a belt.
  lead?: ReactNode;
  // Goes after the name while the picker is closed, like a club admin's star.
  mark?: string;
}

// Fewer than this fit on a screen, and need no search box.
const SEARCH_FROM = 9;

// Picks one or many out of a list. Closed it's a field that says what is
// picked; a tap opens the list under it. One is picked and it closes again,
// many are ticked on and off until the next tap on the field.
export function Picker({
  label,
  what = label.toLowerCase(),
  options,
  picked: saved,
  onChange,
  single = false,
  orType = false,
  startOpen = false,
  beside,
}: {
  label: string;
  // The options in the plural, for the search box.
  what?: string;
  options: PickerOption[];
  picked: number[];
  // Saves everyone who is picked now, or what was typed instead.
  onChange: (ids: number[], typed: string) => unknown;
  single?: boolean;
  // What isn't in the list can be typed, like a hall that nobody saved.
  orType?: boolean;
  // For one that somebody has just asked for.
  startOpen?: boolean;
  // A second control on the row of someone picked.
  beside?: (id: number) => ReactNode;
}) {
  const typed = useRef("");
  const { ids: picked, change, error } = useSavedList(saved, (ids) =>
    onChange(ids, typed.current)
  );
  const id = useId();
  const field = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // While it's open: who was picked when it opened. They stand first, and
  // stay there, so that no row moves under a finger.
  const [firstUp, setFirstUp] = useState<number[] | null>(startOpen ? saved : null);
  const [query, setQuery] = useState("");
  const open = firstUp !== null;

  useEffect(() => {
    if (open) list.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);

  function toggle() {
    setQuery("");
    setFirstUp(open ? null : picked);
  }

  function pick(option: PickerOption) {
    typed.current = "";
    const others = single ? [] : picked.filter((p) => p !== option.id);
    change(picked.includes(option.id) ? others : [...others, option.id]);
    if (!single) return;
    toggle();
    field.current?.focus();
  }

  function useTyped() {
    typed.current = query.trim();
    change([]);
    toggle();
    field.current?.focus();
  }

  const chosen = options.filter((o) => picked.includes(o.id));
  const q = query.trim().toLowerCase();
  const canType = orType && q && !options.some((o) => o.name.toLowerCase() === q);
  const rank = (o: PickerOption) => (firstUp?.includes(o.id) ? 0 : 1);
  const results = options
    .filter((o) => o.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b));

  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-label`} className="text-sm font-medium text-stone-900">
        {label}
        {!single && ` (${chosen.length})`}
      </span>
      <div className="overflow-hidden rounded-xl border border-stone-300 bg-white">
        <button
          ref={field}
          type="button"
          id={`${id}-field`}
          aria-labelledby={`${id}-label ${id}-field`}
          aria-expanded={open}
          onClick={toggle}
          className="flex min-h-[44px] w-full items-center gap-2 px-3 text-left -outline-offset-2"
        >
          {single && chosen[0]?.lead}
          <span className={`flex-1 truncate ${chosen.length ? "" : "text-stone-600"}`}>
            {chosen.map((o) => o.name + (o.mark ?? "")).join(", ") || "None"}
          </span>
          <Icon
            name="chevron"
            size={20}
            className={`text-stone-600 ${open ? "rotate-180" : ""}`}
          />
        </button>
        {open && (
          <div ref={list} className="border-t border-stone-200">
            {(orType || options.length >= SEARCH_FROM) && (
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${what}${orType ? " or type one" : ""}...`}
                className="min-h-[44px] w-full border-b border-stone-200 px-3 -outline-offset-2"
              />
            )}
            <div className="flex max-h-64 flex-col divide-y divide-stone-200 overflow-y-auto">
              {canType && (
                <button
                  type="button"
                  onClick={useTyped}
                  className="flex min-h-[44px] items-center justify-between gap-3 px-3 text-left"
                >
                  <span className="min-w-0 break-words">“{query.trim()}”</span>
                  <span className="shrink-0 text-sm">Use this</span>
                </button>
              )}
              {results.map((o) => {
                const on = picked.includes(o.id);
                return (
                  <div
                    key={o.id}
                    className={`flex items-center gap-1 px-3 ${
                      on ? "bg-green-50 text-green-800" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => pick(o)}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-3 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {o.lead}
                        <span className="min-w-0 break-words">{o.name}</span>
                      </span>
                      <span className="shrink-0 text-sm">
                        {single
                          ? on
                            ? "✓ Selected"
                            : "Select"
                          : on
                            ? "✓ Added"
                            : "+ Add"}
                      </span>
                    </button>
                    {on && saved.includes(o.id) && beside?.(o.id)}
                  </div>
                );
              })}
              {results.length === 0 && !canType && (
                <p className="px-3 py-3 text-sm text-stone-600">No matches.</p>
              )}
            </div>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

// The styles of an athlete or a coach, at `path`.
export function StylesPicker({
  path,
  options,
}: {
  path: string;
  options: PickerOption[];
}) {
  const api = useApi();
  const { rows, setRows, failed, retry } = useRows<number>(path, "styleIds");
  // Not as "None": the next tap would save that.
  if (failed) return <LoadFailed what="styles" onRetry={retry} />;
  if (!rows) return null;
  return (
    <Picker
      label="Styles"
      options={options}
      picked={rows}
      onChange={async (styleIds) => {
        await api.put(path, { styleIds });
        setRows(styleIds);
      }}
    />
  );
}
