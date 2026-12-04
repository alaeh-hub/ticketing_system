import { useEffect, useRef } from "react";

/** True when the keystroke belongs to a text field, a menu or a dialog rather than the page. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("input, textarea, select, [contenteditable], [role=combobox], [role=listbox], [role=dialog]");
}

/**
 * Single keys ("c", "?") and two-key sequences ("g t") that run when nothing is being typed.
 * The handler map may change every render; the listener is attached once.
 */
export function useHotkeys(map: Record<string, () => void>): void {
  const latest = useRef(map);
  latest.current = map;

  useEffect(() => {
    let buffer = "";
    let timer = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key.length !== 1) return;
      const seq = buffer ? `${buffer} ${e.key}` : e.key;
      const handlers = latest.current;
      if (handlers[seq]) {
        e.preventDefault();
        buffer = "";
        window.clearTimeout(timer);
        handlers[seq]!();
        return;
      }
      // Start of a longer sequence?
      if (Object.keys(handlers).some((k) => k.startsWith(`${e.key} `))) {
        buffer = e.key;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => (buffer = ""), 900);
      } else buffer = "";
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, []);
}
