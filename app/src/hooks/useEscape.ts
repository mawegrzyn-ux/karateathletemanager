import { useEffect, useRef } from "react";

// What's open on top of the page, the last one opened at the end.
const open: { current: () => void }[] = [];

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented || open.length === 0) return;
  // Out of a field first: that saves it, and nothing half typed is lost by
  // one key.
  const field = document.activeElement;
  if (
    field instanceof HTMLElement &&
    (field.isContentEditable || field.matches("input, textarea, select"))
  ) {
    field.blur();
    return;
  }
  open[open.length - 1].current();
}

// The Escape key closes a panel or a question, and only the one on top.
export function useEscape(isOpen: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    if (open.length === 0) window.addEventListener("keydown", onKeyDown);
    open.push(close);
    return () => {
      open.splice(open.indexOf(close), 1);
      if (open.length === 0) window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);
}
