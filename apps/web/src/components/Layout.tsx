import { useCallback, useEffect, useState } from "react";
import { Link, Outlet, useNavigate, useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MagnifyingGlass } from "@phosphor-icons/react";
import type { Project, User } from "@ticketing/shared";
import { api, tokenStore } from "../api";
import { useHotkeys } from "../hotkeys";
import { useAuth } from "../auth";
import { errMsg } from "../util";
import { Avatar } from "./Badges";
import { Select } from "./Select";
import { CommandPalette, ShortcutsDialog } from "./CommandPalette";
import { NotificationsMenu } from "./NotificationsMenu";
import { ToastProvider } from "./Toast";
import { Dock, SideNav, SignOutButton, ThemeToggle } from "./Chrome";
import { Scramble } from "./Scramble";

export interface LayoutContext {
  project: Project;
  users: User[];
}
export const useLayout = () => useOutletContext<LayoutContext>();

const PROJECT_KEY = "ticketing.project";

/** Refetch what changed when a teammate (or a webhook) changes something. Falls back to polling if the stream drops. */
function useLiveUpdates() {
  const qc = useQueryClient();
  useEffect(() => {
    const token = tokenStore.get();
    if (!token) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.onmessage = (m) => {
      let key: string | undefined;
      try { key = JSON.parse(m.data).ticketKey; } catch { /* ignore malformed frames */ }
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
      qc.invalidateQueries({ queryKey: ["workload"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
      if (key) qc.invalidateQueries({ queryKey: ["ticket", key] });
    };
    return () => es.close();
  }, [qc]);
}

export function Layout() {
  const { user, logout } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  useLiveUpdates();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const users = useQuery({ queryKey: ["users"], queryFn: api.users });
  const [projectId, setProjectId] = useState<number | null>(() => Number(localStorage.getItem(PROJECT_KEY)) || null);
  const [creating, setCreating] = useState(false);

  const project = projects.data?.find((p) => p.id === projectId) ?? projects.data?.[0];
  useEffect(() => {
    if (project) localStorage.setItem(PROJECT_KEY, String(project.id));
  }, [project]);

  const pickProject = useCallback((id: number) => setProjectId(id), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useHotkeys({
    c: () => navigate("/?new=1"),
    "g t": () => navigate("/"),
    "g a": () => navigate("/activity"),
    "g w": () => navigate("/workload"),
    "g p": () => navigate("/profile"),
    "?": () => setHelp(true),
  });

  return (
    <ToastProvider>
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>

      <aside className="side">
        <Link to="/" className="brand" aria-label="BOSS home">
          <img src="/boss-logo-64.png" srcSet="/boss-logo-64.png 1x, /boss-logo-192.png 3x" alt="" width={36} height={36} />
          <span className="brand-name"><Scramble text="BOSS" /><span className="brand-sub">/tickets</span></span>
        </Link>
        <SideNav />
        <div className="side-foot">
          <ThemeToggle />
          <SignOutButton onClick={logout}>Sign out</SignOutButton>
        </div>
      </aside>

      <div className="content">
        <header className="topbar">
          <Link to="/" className="brand brand-compact" aria-label="BOSS home">
            <img src="/boss-logo-64.png" srcSet="/boss-logo-64.png 1x, /boss-logo-192.png 3x" alt="" width={32} height={32} />
          </Link>
          <div className="topbar-mid">
            {projects.data && project && (
              <>
                <label className="visually-hidden" htmlFor="project">Project</label>
                <Select
                  id="project"
                  variant="bar"
                  value={String(project.id)}
                  onChange={(v) => setProjectId(Number(v))}
                  options={projects.data.map((p) => ({ value: String(p.id), label: `${p.name} (${p.key})` }))}
                />
                {user?.role === "ADMIN" && (
                  <button className="btn-ghost" onClick={() => setCreating(true)}>New project</button>
                )}
              </>
            )}
          </div>
          <div className="topbar-right">
            <button className="palette-trigger" onClick={() => setPalette(true)} aria-label="Open command palette">
              <MagnifyingGlass size={16} aria-hidden />
              <span>Search or jump to</span>
              <kbd className="kbd-inline">Ctrl K</kbd>
            </button>
            <button className="btn-ghost icon-btn palette-icon" onClick={() => setPalette(true)} aria-label="Open command palette">
              <MagnifyingGlass size={18} aria-hidden />
            </button>
            <NotificationsMenu />
            <Link to="/profile" className="profile-link" aria-label="Profile">
              <Avatar name={user!.name} size={30} />
              <span className="who">{user!.name}</span>
            </Link>
            <SignOutButton onClick={logout} className="btn-ghost icon-btn only-mobile" />
          </div>
        </header>

        <main className="main" id="main">
          {projects.isError && <div className="banner error">{errMsg(projects.error)}</div>}
          {project && users.data ? (
            <Outlet context={{ project, users: users.data } satisfies LayoutContext} />
          ) : (
            !projects.isError && (
              <div className="stack" role="status" aria-label="Loading">
                <div className="skeleton" style={{ height: 32, width: 240 }} />
                <div className="skeleton" style={{ height: 220 }} />
              </div>
            )
          )}
        </main>
      </div>

      <Dock />

      {palette && (
        <CommandPalette project={project} projects={projects.data ?? []} onPickProject={pickProject} onClose={() => setPalette(false)} />
      )}
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}

      {creating && (
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            qc.invalidateQueries({ queryKey: ["projects"] });
            setProjectId(p.id);
            setCreating(false);
          }}
        />
      )}
    </div>
    </ToastProvider>
  );
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const m = useMutation({ mutationFn: () => api.createProject(key, name), onSuccess: onCreated });
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="New project"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <h2>New project</h2>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </label>
        <label>
          Key
          <input
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            placeholder="WEB"
            maxLength={10}
            required
          />
          <small className="muted">Tickets are numbered with this prefix, like {key || "WEB"}-1.</small>
        </label>
        {m.isError && <div className="banner error">{errMsg(m.error)}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={m.isPending}>Create project</button>
        </div>
      </form>
    </div>
  );
}
