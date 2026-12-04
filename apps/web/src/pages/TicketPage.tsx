import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LINK_KINDS,
  LINK_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TICKET_TYPES,
  TRANSITIONS,
  TYPE_LABELS,
  type Comment,
  type LinkKind,
  type Priority,
  type Status,
  type TicketDetail,
  type TicketEvent,
  type TicketType,
} from "@ticketing/shared";
import { Select } from "../components/Select";
import { Markdown } from "../components/Markdown";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { useToast } from "../components/Toast";
import { useHotkeys } from "../hotkeys";
import { api } from "../api";
import { useAuth } from "../auth";
import { Avatar, StatusBadge } from "../components/Badges";
import { useLayout } from "../components/Layout";
import { parseLabels } from "../components/TicketDialog";
import { errMsg, fullDate, timeAgo } from "../util";

function describeEvent(e: TicketEvent): string {
  const label = (s: string | null) => (s && s in STATUS_LABELS ? STATUS_LABELS[s as Status] : s);
  switch (e.field) {
    case "created":
      return "created this ticket";
    case "status":
      return `moved it from ${label(e.oldValue)} to ${label(e.newValue)}`;
    case "assignee":
      if (!e.newValue) return `unassigned ${e.oldValue ?? "it"}`;
      return e.oldValue ? `reassigned it from ${e.oldValue} to ${e.newValue}` : `assigned it to ${e.newValue}`;
    case "description":
      return "edited the description";
    case "priority":
      return `changed priority from ${PRIORITY_LABELS[e.oldValue as Priority] ?? e.oldValue} to ${PRIORITY_LABELS[e.newValue as Priority] ?? e.newValue}`;
    case "type":
      return `changed type from ${TYPE_LABELS[e.oldValue as TicketType] ?? e.oldValue} to ${TYPE_LABELS[e.newValue as TicketType] ?? e.newValue}`;
    case "title":
      return `renamed it from "${e.oldValue}"`;
    case "labels":
      return `set labels to ${e.newValue ? e.newValue.split(",").join(", ") : "none"}`;
    case "due date":
      return e.newValue ? `set the due date to ${e.newValue}` : "cleared the due date";
    case "sprint":
      return e.newValue ? `moved it to sprint ${e.newValue}` : "removed it from its sprint";
    case "link":
      return e.newValue ?? "removed a relation";
    default:
      return `changed ${e.field}`;
  }
}

export function TicketPage() {
  const { key = "" } = useParams();
  const { users } = useLayout();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [comment, setComment] = useState("");
  const [labels, setLabels] = useState<string | null>(null);
  const [linkKind, setLinkKind] = useState<LinkKind>("BLOCKS");
  const [linkTarget, setLinkTarget] = useState("");

  // Live updates arrive over the event stream; this poll is only a fallback.
  const ticket = useQuery({ queryKey: ["ticket", key], queryFn: () => api.getTicket(key), refetchInterval: 60_000 });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["ticket", key] });
    qc.invalidateQueries({ queryKey: ["tickets"] });
  };
  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateTicket>[1]) => api.updateTicket(key, patch),
    onSuccess: () => {
      setEditing(false);
      setLabels(null);
      refresh();
    },
  });
  const transition = useMutation({ mutationFn: (s: Status) => api.transition(key, s), onSuccess: refresh });
  const addComment = useMutation({
    mutationFn: () => api.addComment(key, comment),
    onSuccess: () => {
      setComment("");
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteTicket(key),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      navigate("/");
      toast({
        message: `${key.toUpperCase()} deleted`,
        actionLabel: "Undo",
        onAction: () =>
          api.restoreTicket(key).then(() => {
            qc.invalidateQueries({ queryKey: ["tickets"] });
            navigate(`/t/${key.toUpperCase()}`);
          }),
      });
    },
  });
  const addLink = useMutation({
    mutationFn: () => api.addLink(key, linkKind, linkTarget.trim()),
    onSuccess: () => {
      setLinkTarget("");
      refresh();
    },
  });
  const removeLink = useMutation({ mutationFn: (id: number) => api.removeLink(key, id), onSuccess: refresh });
  const editComment = useMutation({
    mutationFn: ({ id, body }: { id: number; body: string }) => api.editComment(key, id, body),
    onSuccess: refresh,
  });
  const deleteComment = useMutation({ mutationFn: (id: number) => api.deleteComment(key, id), onSuccess: refresh });

  useHotkeys({ e: () => ticket.data && !editing && startEdit() });

  if (ticket.isPending) return <p className="muted">Loading…</p>;
  if (ticket.isError) {
    return (
      <div className="empty">
        <h2>{key.toUpperCase()} couldn't be loaded</h2>
        <p className="muted">{errMsg(ticket.error)}</p>
        <Link className="btn" to="/">Back to tickets</Link>
      </div>
    );
  }

  const t: TicketDetail = ticket.data;
  const error = update.error ?? transition.error ?? addComment.error ?? remove.error ?? addLink.error ?? removeLink.error ?? editComment.error ?? deleteComment.error;
  const canDelete = user?.role === "ADMIN" || user?.id === t.reporter.id;

  function startEdit() {
    setTitle(t.title);
    setDescription(t.description);
    setEditing(true);
  }
  function saveEdit(e: FormEvent) {
    e.preventDefault();
    update.mutate({ title, description });
  }
  function submitComment(e: FormEvent) {
    e.preventDefault();
    if (comment.trim()) addComment.mutate();
  }

  return (
    <div className="ticket-page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">{t.projectKey}</Link>
        <span aria-hidden>/</span>
        <span className="key">{t.key}</span>
      </nav>

      {error && <div className="banner error" role="alert">{errMsg(error)}</div>}

      <div className="ticket-layout">
        <div className="ticket-main">
          {editing ? (
            <form onSubmit={saveEdit} className="stack">
              <label>
                Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={255} autoFocus />
              </label>
              <MarkdownEditor label="Description" value={description} onChange={setDescription} users={users} rows={10} />
              <div className="row">
                <button className="btn primary" disabled={update.isPending}>Save changes</button>
                <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <div className="title-row">
                <h1>{t.title}</h1>
                <button className="btn" onClick={startEdit}>Edit</button>
              </div>
              {t.description ? (
                <Markdown className="description" source={t.description} />
              ) : (
                <p className="muted">No description yet. Press e to add steps to reproduce or acceptance criteria.</p>
              )}
            </>
          )}

          <section aria-labelledby="comments-h" className="section">
            <h2 id="comments-h">Comments <span className="count">{t.comments.length}</span></h2>
            <ul className="comments">
              {t.comments.map((c) => (
                <CommentItem
                  key={c.id}
                  comment={c}
                  users={users}
                  canEdit={user?.id === c.author.id}
                  canDelete={user?.id === c.author.id || user?.role === "ADMIN"}
                  busy={editComment.isPending || deleteComment.isPending}
                  onSave={(body) => editComment.mutateAsync({ id: c.id, body })}
                  onDelete={() => window.confirm("Delete this comment?") && deleteComment.mutate(c.id)}
                />
              ))}
            </ul>
            <form onSubmit={submitComment} className="stack">
              <MarkdownEditor
                label="Add a comment"
                value={comment}
                onChange={setComment}
                users={users}
                rows={3}
                placeholder="Write a comment. Use @name to mention someone."
                onSubmit={() => comment.trim() && addComment.mutate()}
              />
              <div><button className="btn primary" disabled={!comment.trim() || addComment.isPending}>Comment</button></div>
            </form>
          </section>
        </div>

        <aside className="ticket-side">
          <div className="prop">
            <span className="prop-name">Status</span>
            <StatusBadge status={t.status} />
            <div className="transitions">
              {TRANSITIONS[t.status].map((s) => (
                <button key={s} className="btn small" disabled={transition.isPending} onClick={() => transition.mutate(s)}>
                  Move to {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </div>

          <label className="prop">
            <span className="prop-name">Assignee</span>
            <Select
              value={t.assignee ? String(t.assignee.id) : ""}
              onChange={(v) => update.mutate({ assigneeId: v ? Number(v) : null })}
              options={[{ value: "", label: "Unassigned" }, ...users.map((u) => ({ value: String(u.id), label: u.name }))]}
            />
          </label>

          <label className="prop">
            <span className="prop-name">Priority</span>
            <Select value={t.priority} onChange={(v) => update.mutate({ priority: v as Priority })} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))} />
          </label>

          <label className="prop">
            <span className="prop-name">Type</span>
            <Select value={t.type} onChange={(v) => update.mutate({ type: v as TicketType })} options={TICKET_TYPES.map((x) => ({ value: x, label: TYPE_LABELS[x] }))} />
          </label>

          <label className="prop">
            <span className="prop-name">Due date</span>
            <input
              type="date"
              value={t.dueDate ?? ""}
              onChange={(e) => update.mutate({ dueDate: e.target.value || null })}
              className={isOverdue(t) ? "overdue" : ""}
            />
            {isOverdue(t) && <small className="overdue-note">Overdue</small>}
          </label>

          <label className="prop">
            <span className="prop-name">Sprint</span>
            <input
              key={t.sprint ?? ""}
              defaultValue={t.sprint ?? ""}
              maxLength={40}
              placeholder="None"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== (t.sprint ?? "")) update.mutate({ sprint: v || null });
              }}
            />
          </label>

          <form
            className="prop"
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate({ labels: parseLabels(labels ?? t.labels.join(",")) });
            }}
          >
            <label className="prop-name" htmlFor="labels">Labels</label>
            <input
              id="labels"
              value={labels ?? t.labels.join(", ")}
              onChange={(e) => setLabels(e.target.value)}
              onBlur={() => labels !== null && update.mutate({ labels: parseLabels(labels) })}
              placeholder="auth, frontend"
            />
          </form>

          <section className="prop" aria-labelledby="links-h">
            <h2 id="links-h" className="prop-name">Relations</h2>
            {t.links.length > 0 && (
              <ul className="links">
                {t.links.map((l) => (
                  <li key={l.id}>
                    <span className="muted">{LINK_LABELS[l.kind][l.direction]}</span>
                    <Link to={`/t/${l.ticket.key}`} className="key">{l.ticket.key}</Link>
                    <span className="link-title">{l.ticket.title}</span>
                    <StatusBadge status={l.ticket.status} />
                    <button className="btn-link" aria-label={`Remove relation to ${l.ticket.key}`} onClick={() => removeLink.mutate(l.id)}>remove</button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="link-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (linkTarget.trim()) addLink.mutate();
              }}
            >
              <Select
                label="Relation type"
                value={linkKind}
                onChange={(v) => setLinkKind(v as LinkKind)}
                options={LINK_KINDS.map((k) => ({ value: k, label: LINK_LABELS[k].out }))}
              />
              <input value={linkTarget} onChange={(e) => setLinkTarget(e.target.value.toUpperCase())} placeholder="WEB-12" aria-label="Ticket key" maxLength={30} />
              <button className="btn small" disabled={!linkTarget.trim() || addLink.isPending}>Add</button>
            </form>
          </section>

          <dl className="facts">
            <div><dt>Reporter</dt><dd>{t.reporter.name}</dd></div>
            <div><dt>Created</dt><dd title={fullDate(t.createdAt)}>{timeAgo(t.createdAt)}</dd></div>
            <div><dt>Updated</dt><dd title={fullDate(t.updatedAt)}>{timeAgo(t.updatedAt)}</dd></div>
          </dl>

          <section aria-labelledby="history-h">
            <h2 id="history-h" className="side-h">History</h2>
            <ol className="history">
              {[...t.events].reverse().map((e) => (
                <li key={e.id}>
                  <span><strong>{e.actor.name}</strong> {describeEvent(e)}</span>
                  <time className="muted" title={fullDate(e.createdAt)}>{timeAgo(e.createdAt)}</time>
                </li>
              ))}
            </ol>
          </section>

          {canDelete && (
            <button
              className="btn danger small"
              onClick={() => window.confirm(`Delete ${t.key}? This can't be undone.`) && remove.mutate()}
              disabled={remove.isPending}
            >
              Delete ticket
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}

const isOverdue = (t: TicketDetail) => !!t.dueDate && t.status !== "DONE" && t.dueDate < new Date().toISOString().slice(0, 10);

interface CommentItemProps {
  comment: Comment;
  users: import("@ticketing/shared").User[];
  canEdit: boolean;
  canDelete: boolean;
  busy: boolean;
  onSave: (body: string) => Promise<unknown>;
  onDelete: () => void;
}

function CommentItem({ comment: c, users, canEdit, canDelete, busy, onSave, onDelete }: CommentItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.body);
  return (
    <li>
      <Avatar name={c.author.name} size={28} />
      <div className="comment-body">
        <div className="comment-meta">
          <strong>{c.author.name}</strong>
          <span className="muted" title={fullDate(c.createdAt)}>{timeAgo(c.createdAt)}</span>
          {c.editedAt && <span className="muted" title={fullDate(c.editedAt)}>edited</span>}
          {!editing && (canEdit || canDelete) && (
            <span className="comment-actions">
              {canEdit && <button className="btn-link" onClick={() => (setDraft(c.body), setEditing(true))}>Edit</button>}
              {canDelete && <button className="btn-link" onClick={onDelete}>Delete</button>}
            </span>
          )}
        </div>
        {editing ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) onSave(draft).then(() => setEditing(false));
            }}
          >
            <MarkdownEditor label="Edit comment" value={draft} onChange={setDraft} users={users} rows={3} autoFocus />
            <div className="row">
              <button className="btn primary small" disabled={!draft.trim() || busy}>Save</button>
              <button type="button" className="btn small" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <Markdown source={c.body} />
        )}
      </div>
    </li>
  );
}
