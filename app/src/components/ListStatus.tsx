import { useEffect, type ReactNode } from "react";
import { Spinner } from "./ui";

// What a screen says when it has nothing to show: one sentence on why, and at
// most one button that gets on with it.
export function Message({
  children,
  action,
  onAction,
  urgent,
}: {
  children: ReactNode;
  action?: string;
  onAction?: () => void;
  urgent?: boolean;
}) {
  return (
    <div
      role={urgent ? "alert" : "status"}
      className="flex flex-col items-center gap-4 px-4 py-10 text-center"
    >
      <p className="max-w-xs text-balance break-words text-stone-600">{children}</p>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className={`min-h-[44px] rounded-full px-6 font-medium ${
            urgent
              ? "bg-red-600 text-white"
              : "border border-stone-300 bg-white text-stone-700"
          }`}
        >
          {action}
        </button>
      )}
    </div>
  );
}

// Something didn't arrive. Tries again by itself once the phone is back online.
export function LoadFailed({
  what,
  onRetry,
}: {
  what: string;
  onRetry: () => void;
}) {
  useEffect(() => {
    const retry = () => onRetry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [onRetry]);

  return (
    <Message urgent action="Try again" onAction={onRetry}>
      {navigator.onLine
        ? `The ${what} couldn't be loaded.`
        : `You're offline, so the ${what} can't be loaded.`}
    </Message>
  );
}

// Goes with the rows of a list and speaks up only when there are none: still
// loading, didn't load, nothing matches, nothing there yet.
export function ListStatus({
  what,
  loading,
  failed,
  onRetry,
  shown,
  query = "",
  filtered = false,
  onClear,
  canAdd = false,
}: {
  what: string;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  shown: number;
  query?: string;
  filtered?: boolean;
  onClear?: () => void;
  canAdd?: boolean;
}) {
  if (failed) return <LoadFailed what={what} onRetry={onRetry} />;
  if (loading) {
    return (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );
  }
  if (shown > 0) return null;
  if (query.trim() || filtered) {
    return (
      <NoMatch query={query} filtered={filtered} onClear={() => onClear?.()} />
    );
  }
  return (
    <Message>
      No {what} yet.{canAdd && " Tap + to add one."}
    </Message>
  );
}

export function NoMatch({
  query,
  filtered,
  onClear,
  where = "",
}: {
  query: string;
  filtered: boolean;
  onClear: () => void;
  // Where it looked, if that isn't everywhere.
  where?: string;
}) {
  const searched = query.trim();
  const wanted = searched ? `\u201c${searched}\u201d` : "the filter";
  return (
    <Message
      action={
        !searched
          ? "Clear filter"
          : filtered
            ? "Clear search and filter"
            : "Clear search"
      }
      onAction={onClear}
    >
      Nothing matches {wanted}
      {where}.
    </Message>
  );
}
