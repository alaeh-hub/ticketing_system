import { useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import type { User } from "@ticketing/shared";
import { Markdown } from "./Markdown";

interface Props {
  value: string;
  onChange: (v: string) => void;
  users?: User[];
  rows?: number;
  placeholder?: string;
  label: string;
  autoFocus?: boolean;
  /** Ctrl/Cmd+Enter */
  onSubmit?: () => void;
}

const handleOf = (u: User) => u.email.split("@")[0]!.toLowerCase();

/** Textarea with a Write/Preview switch and @mention suggestions. */
export function MarkdownEditor({ value, onChange, users = [], rows = 5, placeholder, label, autoFocus, onSubmit }: Props) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);

  const matches = mention
    ? users.filter((u) => handleOf(u).startsWith(mention.query.toLowerCase()) || u.name.toLowerCase().startsWith(mention.query.toLowerCase())).slice(0, 6)
    : [];

  function onInput(e: ChangeEvent<HTMLTextAreaElement>) {
    const text = e.target.value;
    onChange(text);
    const caret = e.target.selectionStart;
    const m = /(^|\s)@([a-z0-9._-]*)$/i.exec(text.slice(0, caret));
    if (m) {
      setMention({ start: caret - m[2]!.length - 1, query: m[2]! });
      setActive(0);
    } else setMention(null);
  }

  function pick(u: User) {
    if (!mention) return;
    const caret = ref.current!.selectionStart;
    const next = `${value.slice(0, mention.start)}@${handleOf(u)} ${value.slice(caret)}`;
    onChange(next);
    setMention(null);
    const pos = mention.start + handleOf(u).length + 2;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (matches.length) {
      if (e.key === "ArrowDown") (e.preventDefault(), setActive((i) => (i + 1) % matches.length));
      else if (e.key === "ArrowUp") (e.preventDefault(), setActive((i) => (i - 1 + matches.length) % matches.length));
      else if (e.key === "Enter" || e.key === "Tab") (e.preventDefault(), pick(matches[active]!));
      else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setMention(null));
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className="mde">
      <div className="mde-bar">
        <label className="visually-hidden" htmlFor={id}>{label}</label>
        <div className="tabs" role="tablist" aria-label="Editor mode">
          <button type="button" role="tab" aria-selected={tab === "write"} onClick={() => setTab("write")}>Write</button>
          <button type="button" role="tab" aria-selected={tab === "preview"} onClick={() => setTab("preview")}>Preview</button>
        </div>
        <span className="muted mde-hint">Markdown, code fences and @mentions</span>
      </div>
      {tab === "write" ? (
        <div className="mde-field">
          <textarea
            id={id}
            ref={ref}
            rows={rows}
            value={value}
            placeholder={placeholder}
            autoFocus={autoFocus}
            onChange={onInput}
            onKeyDown={onKeyDown}
            onBlur={() => setTimeout(() => setMention(null), 120)}
          />
          {matches.length > 0 && (
            <ul className="mention-list" role="listbox" aria-label="Mention a teammate">
              {matches.map((u, i) => (
                <li
                  key={u.id}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active || undefined}
                  onMouseDown={(e) => (e.preventDefault(), pick(u))}
                >
                  <strong>{u.name}</strong> <span className="muted">@{handleOf(u)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mde-preview">
          {value.trim() ? <Markdown source={value} /> : <p className="muted">Nothing to preview.</p>}
        </div>
      )}
    </div>
  );
}
