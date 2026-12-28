import { useEffect, useState } from "react";
import { ApiError, useApi } from "../hooks/useApi";
import type { ItemFields } from "../hooks/useSessionSaves";
import { newExercise } from "../utils/exercises";
import { Drawer, Spinner } from "./ui";

interface ExerciseSearchResult {
  exerciseId: string;
  name: string;
  imageUrl: string | null;
  bodyParts: string[];
  equipments: string[];
  exerciseType: string | null;
}

// Finds an exercise in ExerciseDB (api/src/routes/exerciseSearch.js), with its
// explanation, picture and video, so that nobody has to write or upload those.
// The best match comes first; it doesn't have to contain what was typed.
export function ExerciseSearch({
  open,
  startWith,
  onClose,
  onFound,
  onError,
}: {
  open: boolean;
  // What to look for first.
  startWith: string;
  onClose: () => void;
  onFound: (exercise: ItemFields) => void;
  onError: (message: string) => void;
}) {
  const api = useApi();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ExerciseSearchResult[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  async function search(name: string, nextCursor?: string | null) {
    setSearching(true);
    try {
      const params = new URLSearchParams();
      if (name.trim()) params.set("name", name.trim());
      if (nextCursor) params.set("cursor", nextCursor);
      const res = await api.get<{
        exercises: ExerciseSearchResult[];
        nextCursor: string | null;
        hasNextPage: boolean;
      }>(`/exercise-search?${params.toString()}`);
      setResults((prev) => (nextCursor && prev ? [...prev, ...res.exercises] : res.exercises));
      setCursor(res.nextCursor);
      setHasNextPage(res.hasNextPage);
    } catch (err) {
      setResults((prev) => prev ?? []);
      onError(err instanceof ApiError ? err.message : "Search failed");
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    if (open) {
      setQuery(startWith);
      setResults(null);
      search(startWith);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function choose(exerciseId: string) {
    setLoadingId(exerciseId);
    try {
      const detail = await api.get<{
        name: string;
        explanation: string | null;
        video_url: string | null;
        image_url: string | null;
      }>(`/exercise-search/${encodeURIComponent(exerciseId)}`);
      const { name, explanation, video_url, image_url } = detail;
      onFound({ ...newExercise(name), explanation, video_url, image_url });
      onClose();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Couldn't add that exercise");
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <Drawer open={open} onClose={onClose} title="Find an exercise">
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search(query)}
            placeholder="Search exercises..."
            className="min-h-[44px] flex-1 rounded-xl border border-stone-300 px-3"
          />
          <button
            type="button"
            onClick={() => search(query)}
            disabled={searching}
            className="min-h-[44px] rounded-xl border border-stone-300 px-4 text-sm font-medium disabled:opacity-50"
          >
            Search
          </button>
        </div>

        {results === null ? (
          <div className="flex justify-center p-4">
            <Spinner />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {results.map((r) => (
              <button
                key={r.exerciseId}
                type="button"
                disabled={loadingId !== null}
                onClick={() => choose(r.exerciseId)}
                className="flex min-h-[44px] items-center gap-3 rounded-xl border border-stone-200 p-2 text-left disabled:opacity-50"
              >
                {r.imageUrl && (
                  <img
                    src={r.imageUrl}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-lg object-cover"
                  />
                )}
                <span className="flex flex-1 flex-col">
                  <span className="text-sm font-medium">{r.name}</span>
                  <span className="text-sm text-stone-600">
                    {[...r.bodyParts, ...r.equipments].join(" · ")}
                  </span>
                </span>
                {loadingId === r.exerciseId && <Spinner />}
              </button>
            ))}
            {results.length === 0 && (
              <p className="px-1 py-2 text-sm text-stone-600">No exercises found.</p>
            )}
            {hasNextPage && (
              <button
                type="button"
                onClick={() => search(query, cursor)}
                disabled={searching}
                className="min-h-[44px] rounded-xl border border-stone-300 text-sm font-medium disabled:opacity-50"
              >
                {searching ? "Loading..." : "Load more"}
              </button>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
