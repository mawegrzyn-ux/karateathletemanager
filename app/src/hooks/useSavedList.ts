import { useRef, useState } from "react";

// A list that is saved whole, like the members of a club. A tap shows right
// away, and its save waits for the one before: a list made while that was on
// its way would leave out what it had just put in.
export function useSavedList(
  saved: number[],
  save: (ids: number[]) => unknown
) {
  // What was tapped, until all of it is saved.
  const [wanted, setWanted] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const next = useRef<number[] | null>(null);
  const saving = useRef(false);

  async function change(ids: number[]) {
    setWanted(ids);
    setFailed(false);
    next.current = ids;
    if (saving.current) return;
    saving.current = true;
    try {
      while (next.current) {
        const list = next.current;
        next.current = null;
        await save(list);
      }
    } catch {
      // Back to what is saved.
      next.current = null;
      setFailed(true);
    }
    saving.current = false;
    setWanted(null);
  }

  return {
    ids: wanted ?? saved,
    change,
    error: failed ? "That couldn't be saved. Please try again." : null,
  };
}
