import { useSyncExternalStore } from "react";

// Whether there's room for the layout of a computer: the same width as
// Tailwind's `lg:` and the rules in index.css. Only for what CSS can't do.
const WIDE = "(min-width: 1024px)";

function onResize(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

export function useWide() {
  return useSyncExternalStore(onResize, () => window.matchMedia(WIDE).matches);
}

export function useWindowHeight() {
  return useSyncExternalStore(onResize, () => window.innerHeight);
}
