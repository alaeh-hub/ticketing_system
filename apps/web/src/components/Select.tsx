import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CaretDown, Check } from "@phosphor-icons/react";

export interface SelectOption {
  value: string;
  label: string;
}

interface Props {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Accessible name when no visible <label> wraps the control. */
  label?: string;
  id?: string;
  variant?: "field" | "bar" | "row";
  /** Shown when value matches no option (action-style menus). */
  placeholder?: string;
  disabled?: boolean;
}

interface MenuPos {
  left: number;
  top: number;
  minWidth: number;
  maxHeight: number;
  placement: "below" | "above";
}

const MENU_MAX = 280;
const GAP = 4;

/**
 * Listbox-pattern select. Focus stays on the trigger and the active option is
 * announced through aria-activedescendant. The menu renders in a portal so
 * dialogs with overflow clipping never cut it off.
 */
export function Select({ value, options, onChange, label, id, variant = "field", placeholder, disabled }: Props) {
  const uid = useId();
  const listId = `${uid}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: "", timer: 0 });

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selectedIndex);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const selected = options.find((o) => o.value === value);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - GAP - 8;
    const above = r.top - GAP - 8;
    const placement = below >= Math.min(MENU_MAX, options.length * 34 + 8) || below >= above ? "below" : "above";
    const maxHeight = Math.min(MENU_MAX, placement === "below" ? below : above);
    setPos({
      left: r.left,
      top: placement === "below" ? r.bottom + GAP : r.top - GAP,
      minWidth: r.width,
      maxHeight,
      placement,
    });
  }, [options.length]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const openMenu = () => {
    if (disabled) return;
    setActive(selectedIndex);
    place();
    setOpen(true);
  };

  const commit = (index: number) => {
    const next = options[index];
    if (next && next.value !== value) onChange(next.value);
    close();
  };

  // Dismiss on outside press, resize, or scrolling anything but the menu itself.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close, place]);

  // Keep the active option in view.
  useLayoutEffect(() => {
    if (!open) return;
    menuRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active, pos]);

  const labels = useMemo(() => options.map((o) => o.label.toLowerCase()), [options]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const last = options.length - 1;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); setActive((i) => Math.min(last, i + 1)); break;
      case "ArrowUp": e.preventDefault(); setActive((i) => Math.max(0, i - 1)); break;
      case "Home": e.preventDefault(); setActive(0); break;
      case "End": e.preventDefault(); setActive(last); break;
      case "Enter":
      case " ": e.preventDefault(); commit(active); break;
      case "Escape": e.preventDefault(); e.stopPropagation(); close(); break;
      case "Tab": close(false); break;
      default:
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
          const ta = typeahead.current;
          window.clearTimeout(ta.timer);
          ta.text += e.key.toLowerCase();
          ta.timer = window.setTimeout(() => (ta.text = ""), 600);
          const hit = labels.findIndex((l) => l.startsWith(ta.text));
          if (hit >= 0) setActive(hit);
        }
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        className={`select select-${variant}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${uid}-opt-${active}` : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className="select-value">{selected?.label ?? placeholder ?? ""}</span>
        <CaretDown className="select-caret" size={14} weight="bold" aria-hidden />
      </button>
      {open && pos &&
        createPortal(
          <ul
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-label={label}
            className={`select-menu ${pos.placement}`}
            style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth, maxHeight: pos.maxHeight }}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${uid}-opt-${i}`}
                role="option"
                aria-selected={o.value === value}
                data-active={i === active || undefined}
                className="select-option"
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commit(i)}
              >
                <span>{o.label}</span>
                {o.value === value && <Check size={14} weight="bold" aria-hidden />}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
