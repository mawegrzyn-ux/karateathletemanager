import { Children, useEffect, useState, type ReactNode } from "react";
import { ApiError, useApi } from "../hooks/useApi";
import { Icon } from "./Icon";
import { LoadFailed } from "./ListStatus";
import { Spinner } from "./ui";

// The records of one section, loaded on their own.
export function useRows<T>(path: string, key: string) {
  const api = useApi();
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let wanted = true;
    setRows(null);
    setError(null);
    api
      .get<Record<string, T[]>>(path)
      .then((res) => wanted && setRows(res[key]))
      .catch((err) => wanted && setError(err));
    return () => {
      wanted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, tries]);

  return {
    rows,
    setRows,
    failed: error !== null,
    // Not this person's to see, so there is nothing to show or to retry.
    refused: error instanceof ApiError && error.status === 403,
    retry: () => setTries((n) => n + 1),
  };
}

// One part of a long form: a thin line, a heading and at most one button
// beside it. No box around it: only what can be typed in or picked has one.
export function FormSection({
  title,
  count,
  action,
  loading = false,
  failed = false,
  onRetry,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const ready = !loading && !failed;
  return (
    <section className="flex flex-col gap-2 border-t border-stone-200 pt-2 first:border-t-0 first:pt-0">
      <div className="flex min-h-[44px] items-center justify-between gap-3">
        <h3 className="font-display text-base font-medium uppercase tracking-wide">
          {title}
          {ready && count !== undefined && ` (${count})`}
        </h3>
        {ready && action}
      </div>
      {failed ? (
        <LoadFailed what={title.toLowerCase()} onRetry={() => onRetry?.()} />
      ) : loading ? (
        <Spinner />
      ) : (
        children
      )}
    </section>
  );
}

export function SectionButton({
  name,
  onClick,
  children,
}: {
  // What it says to someone who can't see the heading beside it.
  name?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      onClick={onClick}
      className="-mr-2 min-h-[44px] shrink-0 px-2 font-medium text-red-700"
    >
      {children}
    </button>
  );
}

// Opens the blank form of a section, and closes it again.
export function AddToggle({
  name,
  open,
  onChange,
}: {
  // "Add squad", "Record grading": the verb is what shows.
  name: string;
  open: boolean;
  onChange: (open: boolean) => void;
}) {
  return open ? (
    <SectionButton onClick={() => onChange(false)}>Cancel</SectionButton>
  ) : (
    <SectionButton name={name} onClick={() => onChange(true)}>
      + {name.split(" ")[0]}
    </SectionButton>
  );
}

// The rows of a section, with a line between them. The first few, if there
// are many: a form shouldn't get longer with every grading.
export function Rows({ children, first = 3 }: { children: ReactNode; first?: number }) {
  const rows = Children.toArray(children);
  const [all, setAll] = useState(false);
  const [before, setBefore] = useState(rows.length);
  // One was just added, and may well stand at the end.
  if (rows.length !== before) {
    setBefore(rows.length);
    if (rows.length > before) setAll(true);
  }
  if (rows.length === 0) return null;
  // A button that saves a single row saves nothing.
  const cut = !all && rows.length > first + 1;
  return (
    <div className="flex flex-col divide-y divide-stone-200">
      {cut ? rows.slice(0, first) : rows}
      {cut && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-[44px] text-left font-medium text-red-700"
        >
          Show all {rows.length}
        </button>
      )}
    </div>
  );
}

// A row that opens in place.
export function ExpandingRow({
  open,
  onToggle,
  lead,
  face,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  // A control of its own before the row, such as a handle to move it with.
  lead?: ReactNode;
  face: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center">
        {lead}
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 py-2 text-left"
        >
          <span className="flex min-w-0 flex-1 items-center justify-between">
            {face}
          </span>
          <Icon
            name="chevron"
            size={20}
            className={`text-stone-600 ${open ? "rotate-180" : ""}`}
          />
        </button>
      </div>
      {open && <div className="flex flex-col gap-4 pb-4 pt-2">{children}</div>}
    </div>
  );
}

// The photo beside the name instead of a full-width box above it. Always full
// height, so that its buttons don't cover the face in a wide picture.
export function BesidePhoto({
  photo,
  children,
}: {
  photo: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <div className="w-28 shrink-0 [&_img]:h-40">{photo}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
    </div>
  );
}

// What a form has that is seldom needed, behind one line at its end. Open from
// the start when something is in it already.
export function MoreOptions({
  startOpen = false,
  children,
}: {
  startOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="border-t border-stone-200">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-[44px] w-full items-center justify-between text-left font-medium text-stone-900"
      >
        More options
        <Icon
          name="chevron"
          size={20}
          className={`text-stone-600 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && <div className="flex flex-col gap-4 pb-2 pt-2">{children}</div>}
    </div>
  );
}
