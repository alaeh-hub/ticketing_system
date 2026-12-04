import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "@phosphor-icons/react";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  STATUSES,
  STATUS_LABELS,
  TICKET_TYPES,
  TYPE_LABELS,
  type Priority,
  type Status,
  type Ticket,
  type TicketType,
} from "@ticketing/shared";
import { Select } from "../components/Select";
import { api, type BulkAction } from "../api";
import { useAuth } from "../auth";
import { csvToImportRows, downloadBlob } from "../csv";
import { Board } from "../components/Board";
import { useLayout } from "../components/Layout";
import { TicketDialog } from "../components/TicketDialog";
import { TicketTable } from "../components/TicketTable";
import { useToast } from "../components/Toast";
import { useHotkeys } from "../hotkeys";
import { errMsg } from "../util";

const LIST_PAGE_SIZE = 50;
const BOARD_LIMIT = 200;
const FILTER_KEYS = ["assignee", "priority", "type", "q", "sprint", "overdue"] as const;
type ViewFilters = Partial<Record<(typeof FILTER_KEYS)[number], string>>;

interface SavedView {
  name: string;
  filters: ViewFilters;
  builtin?: boolean;
}

const PRESETS: SavedView[] = [
  { name: "My tickets", filters: { assignee: "me" }, builtin: true },
  { name: "Unassigned", filters: { assignee: "none" }, builtin: true },
  { name: "Critical", filters: { priority: "CRITICAL" }, builtin: true },
  { name: "Bugs", filters: { type: "BUG" }, builtin: true },
  { name: "Overdue", filters: { overdue: "1" }, builtin: true },
];

const sameFilters = (a: ViewFilters, b: ViewFilters) => FILTER_KEYS.every((k) => (a[k] ?? "") === (b[k] ?? ""));

function useSavedViews(userId: number) {
  const storageKey = `ticketing.views.${userId}`;
  const [views, setViews] = useState<SavedView[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    } catch {
      return [];
    }
  });
  const persist = (next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* private mode: views last for this session only */
    }
  };
  return {
    views,
    add: (v: SavedView) => persist([...views.filter((x) => x.name !== v.name), v]),
    remove: (name: string) => persist(views.filter((v) => v.name !== name)),
  };
}

export function TicketsPage() {
  const { project, users } = useLayout();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [savingView, setSavingView] = useState(false);
  const [viewName, setViewName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const saved = useSavedViews(user!.id);

  const view = params.get("view") === "list" ? "list" : "board";
  const assignee = params.get("assignee") ?? "";
  const priority = (params.get("priority") ?? "") as Priority | "";
  const type = (params.get("type") ?? "") as TicketType | "";
  const q = params.get("q") ?? "";
  const sprint = params.get("sprint") ?? "";
  const overdue = params.get("overdue") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const current: ViewFilters = { assignee, priority, type, q, sprint, overdue };

  const [search, setSearch] = useState(q);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" jumps to search, unless the user is already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || el.closest("input, textarea, [contenteditable], [role=combobox], [role=dialog]")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // "c" and the command palette arrive here as ?new=1
  useEffect(() => {
    if (params.get("new") !== "1") return;
    setCreating(true);
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("new");
      return next;
    }, { replace: true });
  }, [params, setParams]);

  useEffect(() => setSearch(q), [q, project.id]);
  useEffect(() => {
    if (search === q) return;
    const id = setTimeout(() => setParam("q", search), 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  // Selections and pages belong to one result set.
  useEffect(() => setSelected(new Set()), [project.id, assignee, priority, type, q, sprint, overdue, view, page]);

  function setParam(key: string, value: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== "page") next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function applyFilters(f: ViewFilters) {
    setParams(
      (prev) => {
        const next = new URLSearchParams();
        if (prev.get("view")) next.set("view", prev.get("view")!);
        for (const k of FILTER_KEYS) if (f[k]) next.set(k, f[k]!);
        return next;
      },
      { replace: true },
    );
  }

  const filters = {
    projectId: project.id,
    assignee: assignee || undefined,
    priority: priority || undefined,
    type: type || undefined,
    q: q || undefined,
    sprint: sprint || undefined,
    overdue: overdue ? ("1" as const) : undefined,
    page: view === "list" ? page : 1,
    pageSize: view === "list" ? LIST_PAGE_SIZE : BOARD_LIMIT,
  };
  const tickets = useQuery({
    queryKey: ["tickets", filters],
    queryFn: () => api.listTickets(filters),
    refetchInterval: 60_000, // fallback; live changes arrive over the event stream
    placeholderData: (prev) => prev,
  });

  const move = useMutation({
    mutationFn: ({ ticket, to }: { ticket: Ticket; to: Status }) => api.transition(ticket.key, to),
    onMutate: () => setMoveError(null),
    onError: (e) => setMoveError(errMsg(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: ["tickets"] }),
  });

  const bulk = useMutation({
    mutationFn: (action: BulkAction) => api.bulk([...selected], action),
    onSuccess: (r) => {
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["tickets"] });
      toast({
        message: r.failed.length
          ? `${r.ok.length} updated, ${r.failed.length} failed: ${r.failed[0]!.key} ${r.failed[0]!.error}`
          : `${r.ok.length} ticket${r.ok.length === 1 ? "" : "s"} updated`,
        duration: r.failed.length ? 9000 : undefined,
      });
    },
    onError: (e) => toast({ message: errMsg(e) }),
  });

  const items = tickets.data?.items ?? [];
  const total = tickets.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  const hasFilters = !!(assignee || priority || type || q || sprint || overdue);

  const sprints = useMemo(() => [...new Set(items.map((t) => t.sprint).filter((s): s is string => !!s))].sort(), [items]);
  const sprintProgress = sprint && items.length ? `${items.filter((t) => t.status === "DONE").length} of ${items.length} done` : "";

  useHotkeys({
    v: () => setParam("view", view === "board" ? "list" : ""),
    j: () => moveFocus(1),
    k: () => moveFocus(-1),
    x: () => toggleFocused(),
  });

  function rows(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>("[data-row]")];
  }
  function moveFocus(delta: number) {
    const list = rows();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement as HTMLElement);
    list[Math.min(list.length - 1, Math.max(0, i < 0 ? (delta > 0 ? 0 : list.length - 1) : i + delta))]!.focus();
  }
  function toggleFocused() {
    const key = (document.activeElement as HTMLElement | null)?.dataset?.key;
    if (view === "list" && key) toggle(key);
  }

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  async function exportCsv() {
    try {
      downloadBlob(await api.exportCsv(project.id), `${project.key}-tickets.csv`);
    } catch (e) {
      toast({ message: errMsg(e) });
    }
  }

  async function importCsv(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { rows: parsed, skipped } = csvToImportRows(await file.text());
      if (!parsed.length) return toast({ message: "No importable rows found. Each row needs a title of 3+ characters." });
      const r = await api.importTickets(project.id, parsed.slice(0, 500));
      qc.invalidateQueries({ queryKey: ["tickets"] });
      toast({
        message: `Imported ${r.created.length} ticket${r.created.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} without a title` : ""}${r.failed.length ? `, ${r.failed.length} failed` : ""}`,
      });
    } catch (err) {
      toast({ message: errMsg(err) });
    }
  }

  function saveView() {
    const name = viewName.trim();
    if (!name) return;
    saved.add({ name, filters: Object.fromEntries(FILTER_KEYS.map((k) => [k, current[k] ?? ""]).filter(([, v]) => v)) });
    setViewName("");
    setSavingView(false);
  }

  const allViews = [...PRESETS, ...saved.views];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p className="muted">
            {tickets.data ? `${total} ticket${total === 1 ? "" : "s"}` : " "}
            {hasFilters ? " match your filters" : ""}
            {sprintProgress ? `, ${sprintProgress}` : ""}
          </p>
        </div>
        <div className="row">
          <button className="btn-ghost" onClick={exportCsv}>Export CSV</button>
          <button className="btn-ghost" onClick={() => fileRef.current?.click()}>Import CSV</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="visually-hidden" tabIndex={-1} aria-label="Import tickets from a CSV file" onChange={importCsv} />
          <button className="btn primary" onClick={() => setCreating(true)}>New ticket</button>
        </div>
      </div>

      <div className="views" role="group" aria-label="Saved views">
        {allViews.map((v) => {
          const active = hasFilters && sameFilters(current, v.filters);
          return (
            <span key={v.name} className={`view-chip ${active ? "active" : ""}`}>
              <button aria-pressed={active} onClick={() => (active ? applyFilters({}) : applyFilters(v.filters))}>{v.name}</button>
              {!v.builtin && (
                <button className="chip-x" aria-label={`Delete view ${v.name}`} onClick={() => saved.remove(v.name)}>
                  <X size={12} weight="bold" aria-hidden />
                </button>
              )}
            </span>
          );
        })}
        {hasFilters && !savingView && !allViews.some((v) => sameFilters(current, v.filters)) && (
          <button className="btn-link" onClick={() => setSavingView(true)}>Save this view</button>
        )}
        {savingView && (
          <form className="row" onSubmit={(e) => (e.preventDefault(), saveView())}>
            <input className="view-name" autoFocus aria-label="View name" placeholder="View name" value={viewName} maxLength={30} onChange={(e) => setViewName(e.target.value)} />
            <button className="btn small primary" disabled={!viewName.trim()}>Save</button>
            <button type="button" className="btn small" onClick={() => setSavingView(false)}>Cancel</button>
          </form>
        )}
      </div>

      <div className="toolbar">
        <div className="seg" role="group" aria-label="View">
          <button aria-pressed={view === "board"} onClick={() => setParam("view", "")}>Board</button>
          <button aria-pressed={view === "list"} onClick={() => setParam("view", "list")}>List</button>
        </div>
        <span className="search-wrap">
          <input
            ref={searchRef}
            className="search"
            type="search"
            placeholder="Search title, description or key"
            aria-label="Search tickets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!search && <kbd className="kbd" aria-hidden>/</kbd>}
        </span>
        <Select
          label="Assignee"
          value={assignee}
          onChange={(v) => setParam("assignee", v)}
          options={[
            { value: "", label: "Anyone" },
            { value: "me", label: "Assigned to me" },
            { value: "none", label: "Unassigned" },
            ...users.map((u) => ({ value: String(u.id), label: u.name })),
          ]}
        />
        <Select
          label="Priority"
          value={priority}
          onChange={(v) => setParam("priority", v)}
          options={[{ value: "", label: "Any priority" }, ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))]}
        />
        <Select
          label="Type"
          value={type}
          onChange={(v) => setParam("type", v)}
          options={[{ value: "", label: "Any type" }, ...TICKET_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))]}
        />
        {(sprints.length > 0 || sprint) && (
          <Select
            label="Sprint"
            value={sprint}
            onChange={(v) => setParam("sprint", v)}
            options={[{ value: "", label: "Any sprint" }, ...[...new Set([...sprints, ...(sprint ? [sprint] : [])])].map((s) => ({ value: s, label: s }))]}
          />
        )}
        {hasFilters && (
          <button className="btn-link" onClick={() => applyFilters({})}>Clear filters</button>
        )}
      </div>

      {selected.size > 0 && view === "list" && (
        <div className="bulkbar" role="region" aria-label="Bulk actions">
          <strong>{selected.size} selected</strong>
          <Select
            label="Move selected to"
            placeholder="Move to"
            value=""
            onChange={(v) => bulk.mutate({ status: v as Status })}
            options={STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
          />
          <Select
            label="Set priority of selected"
            placeholder="Set priority"
            value=""
            onChange={(v) => bulk.mutate({ priority: v as Priority })}
            options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
          />
          <Select
            label="Assign selected to"
            placeholder="Assign to"
            value=""
            onChange={(v) => bulk.mutate({ assigneeId: v === "none" ? null : Number(v) })}
            options={[{ value: "none", label: "Unassigned" }, ...users.map((u) => ({ value: String(u.id), label: u.name }))]}
          />
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("label") as HTMLInputElement;
              if (input.value.trim()) (bulk.mutate({ addLabel: input.value.trim() }), (input.value = ""));
            }}
          >
            <input name="label" className="view-name" aria-label="Label to add to selected" placeholder="Add label" maxLength={30} />
            <button className="btn small">Add</button>
          </form>
          <button className="btn-link" onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}

      {tickets.isError && <div className="banner error">{errMsg(tickets.error)}</div>}
      {moveError && (
        <div className="banner error" role="alert">
          {moveError} <button className="btn-link" onClick={() => setMoveError(null)}>Dismiss</button>
        </div>
      )}
      {view === "board" && total > BOARD_LIMIT && (
        <div className="banner error" role="status">Showing the {BOARD_LIMIT} most recently updated of {total} tickets. Use filters or the list view to see the rest.</div>
      )}

      {tickets.data && items.length === 0 && view === "list" ? (
        <div className="empty">
          <h2>{hasFilters ? "No tickets match these filters" : "No tickets yet"}</h2>
          <p className="muted">{hasFilters ? "Try removing a filter or searching for something else." : "Create the first ticket to get this project moving."}</p>
          {!hasFilters && <button className="btn primary" onClick={() => setCreating(true)}>New ticket</button>}
        </div>
      ) : view === "board" ? (
        <Board tickets={items} onMove={(ticket, to) => move.mutate({ ticket, to })} />
      ) : (
        <>
          <TicketTable
            tickets={items}
            selected={selected}
            onToggle={toggle}
            onToggleAll={(all) => setSelected(all ? new Set(items.map((t) => t.key)) : new Set())}
          />
          {pages > 1 && (
            <nav className="pager" aria-label="Pagination">
              <span className="muted">
                {(page - 1) * LIST_PAGE_SIZE + 1} to {Math.min(page * LIST_PAGE_SIZE, total)} of {total}
              </span>
              <div className="row">
                <button className="btn small" disabled={page <= 1} onClick={() => setParam("page", String(page - 1))}>Previous</button>
                <span className="pager-page">Page {page} of {pages}</span>
                <button className="btn small" disabled={page >= pages} onClick={() => setParam("page", String(page + 1))}>Next</button>
              </div>
            </nav>
          )}
        </>
      )}

      {creating && (
        <TicketDialog
          projectId={project.id}
          projectKey={project.key}
          users={users}
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            qc.invalidateQueries({ queryKey: ["tickets"] });
            setCreating(false);
            navigate(`/t/${t.key}`);
          }}
        />
      )}
    </>
  );
}
