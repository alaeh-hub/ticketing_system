import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate, useMatch } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { STATUS_LABELS, TRANSITIONS, type Project, type TicketDetail } from "@ticketing/shared";
import { api } from "../api";
import { useAuth } from "../auth";
import { useToast } from "./Toast";
import { errMsg } from "../util";

interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void | Promise<void>;
}

interface Props {
  project: Project | undefined;
  projects: Project[];
  onPickProject: (id: number) => void;
  onClose: () => void;
}

export function CommandPalette({ project, projects, onPickProject, onClose }: Props) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user, logout } = useAuth();
  const onTicket = useMatch("/t/:key");
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const q = query.trim();
  const search = useQuery({
    queryKey: ["palette", project?.id, q],
    queryFn: () => api.listTickets({ projectId: project?.id, q, pageSize: 6 }),
    enabled: q.length >= 2 && !!project,
    placeholderData: (prev) => prev,
  });

  const commands = useMemo<Command[]>(() => {
    const go = (path: string) => () => navigate(path);
    const list: Command[] = [
      { id: "new", label: "New ticket", hint: "c", run: go("/?new=1") },
      { id: "tickets", label: "Go to tickets", hint: "g t", run: go("/") },
      { id: "list", label: "Show list view", run: go("/?view=list") },
      { id: "stages", label: "Show stages view", run: go("/") },
      { id: "activity", label: "Go to activity", hint: "g a", run: go("/activity") },
      { id: "workload", label: "Go to workload", hint: "g w", run: go("/workload") },
      { id: "profile", label: "Go to profile and API tokens", hint: "g p", run: go("/profile") },
      { id: "mine", label: "My open tickets", run: go("/?assignee=me") },
      { id: "overdue", label: "Overdue tickets", run: go("/?overdue=1") },
    ];
    // Actions on the ticket being viewed.
    const current = onTicket ? qc.getQueryData<TicketDetail>(["ticket", onTicket.params.key]) : undefined;
    if (current) {
      for (const s of TRANSITIONS[current.status]) {
        list.push({
          id: `move-${s}`,
          label: `${current.key}: move to ${STATUS_LABELS[s]}`,
          run: async () => {
            try {
              await api.transition(current.key, s);
              qc.invalidateQueries({ queryKey: ["ticket", current.key] });
              qc.invalidateQueries({ queryKey: ["tickets"] });
            } catch (e) {
              toast({ message: errMsg(e) });
            }
          },
        });
      }
      if (user && current.assignee?.id !== user.id) {
        list.push({
          id: "assign-me",
          label: `${current.key}: assign to me`,
          run: async () => {
            await api.updateTicket(current.key, { assigneeId: user.id });
            qc.invalidateQueries({ queryKey: ["ticket", current.key] });
          },
        });
      }
    }
    for (const p of projects) {
      if (p.id !== project?.id) list.push({ id: `project-${p.id}`, label: `Switch to ${p.name} (${p.key})`, run: () => (onPickProject(p.id), navigate("/")) });
    }
    list.push({ id: "logout", label: "Sign out", run: logout });
    return list;
  }, [navigate, onTicket, qc, user, project, projects, onPickProject, logout, toast]);

  const results = useMemo(() => {
    const needle = q.toLowerCase();
    const cmds = needle ? commands.filter((c) => c.label.toLowerCase().includes(needle)) : commands;
    const tickets: Command[] = (search.data?.items ?? []).map((t) => ({
      id: `ticket-${t.key}`,
      label: `${t.key}  ${t.title}`,
      hint: "open",
      run: () => navigate(`/t/${t.key}`),
    }));
    // A typed key like "web-12" always offers a jump, even before the search returns.
    const direct = /^[a-z][a-z0-9]{1,9}-\d+$/i.test(q) && !tickets.some((t) => t.id === `ticket-${q.toUpperCase()}`)
      ? [{ id: "direct", label: `Open ${q.toUpperCase()}`, hint: "open", run: () => navigate(`/t/${q.toUpperCase()}`) }]
      : [];
    return [...direct, ...tickets, ...cmds];
  }, [q, commands, search.data, navigate]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  async function run(c: Command | undefined) {
    if (!c) return;
    onClose();
    await c.run();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") (e.preventDefault(), setActive((i) => Math.min(results.length - 1, i + 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setActive((i) => Math.max(0, i - 1)));
    else if (e.key === "Enter") (e.preventDefault(), void run(results[active]));
    else if (e.key === "Escape") (e.preventDefault(), onClose());
  }

  return (
    <div className="overlay palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input
          ref={inputRef}
          autoFocus
          className="palette-input"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={results.length ? `${listId}-${active}` : undefined}
          aria-label="Search tickets and commands"
          placeholder="Type a ticket key, a title, or a command"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <ul id={listId} role="listbox" className="palette-list">
          {results.length === 0 && <li className="palette-empty muted">Nothing matches "{q}"</li>}
          {results.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              data-active={i === active || undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void run(c)}
            >
              <span className="palette-label">{c.label}</span>
              {c.hint && <kbd className="kbd-inline">{c.hint}</kbd>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const rows: Array<[string, string]> = [
    ["Ctrl K", "Command palette"],
    ["c", "New ticket"],
    ["/", "Search tickets"],
    ["j / k", "Next / previous ticket in a list"],
    ["Enter", "Open the focused ticket"],
    ["x", "Select the focused ticket (list view)"],
    ["v", "Switch between stages and list"],
    ["e", "Edit the open ticket"],
    ["g t", "Go to tickets"],
    ["g a", "Go to activity"],
    ["g w", "Go to workload"],
    ["g p", "Go to profile"],
    ["?", "Show this help"],
  ];
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <dl className="shortcuts">
          {rows.map(([k, label]) => (
            <div key={k}>
              <dt>{label}</dt>
              <dd><kbd className="kbd-inline">{k}</kbd></dd>
            </div>
          ))}
        </dl>
        <div className="dialog-actions"><button className="btn" autoFocus onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
