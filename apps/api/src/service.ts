import type { PoolConnection } from "mysql2/promise";
import {
  canTransition,
  LINK_LABELS,
  MENTION_RE,
  STATUS_LABELS,
  type Comment,
  type LinkKind,
  type TicketLink,
  type CreateTicketInput,
  type ListQuery,
  type Paginated,
  type Priority,
  type Project,
  type Status,
  type Ticket,
  type TicketDetail,
  type TicketEvent,
  type TicketType,
  type UpdateTicketInput,
  type User,
} from "@ticketing/shared";
import { exec, rows, withTx, pool, type Db } from "./db";
import { HttpError } from "./http";
import type { AuthUser } from "./auth";
import { notify, publish, type ChangeEvent } from "./hooks";

/* ---------------- Row mapping ---------------- */

interface TicketRow {
  id: number;
  number: number;
  project_id: number;
  key_prefix: string;
  title: string;
  description: string;
  type: TicketType;
  status: Status;
  priority: Priority;
  labels: string;
  due_date: string | null;
  sprint: string | null;
  reporter_id: number;
  reporter_name: string;
  assignee_id: number | null;
  assignee_name: string | null;
  created_at: Date;
  updated_at: Date;
}

const SELECT_TICKET = `
  SELECT t.id, t.number, t.project_id, p.key_prefix, t.title, t.description, t.type, t.status,
         t.priority, t.labels, t.due_date, t.sprint, t.reporter_id, ru.name AS reporter_name,
         t.assignee_id, au.name AS assignee_name, t.created_at, t.updated_at
  FROM tickets t
  JOIN projects p ON p.id = t.project_id
  JOIN users ru ON ru.id = t.reporter_id
  LEFT JOIN users au ON au.id = t.assignee_id`;

function toTicket(r: TicketRow): Ticket {
  return {
    id: r.id,
    key: `${r.key_prefix}-${r.number}`,
    number: r.number,
    projectId: r.project_id,
    projectKey: r.key_prefix,
    title: r.title,
    description: r.description,
    type: r.type,
    status: r.status,
    priority: r.priority,
    labels: r.labels ? r.labels.split(",") : [],
    dueDate: r.due_date ?? null,
    sprint: r.sprint ?? null,
    reporter: { id: r.reporter_id, name: r.reporter_name },
    assignee: r.assignee_id ? { id: r.assignee_id, name: r.assignee_name ?? "" } : null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export function parseKey(key: string): { prefix: string; number: number } {
  const m = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(key);
  if (!m) throw new HttpError(400, "Invalid ticket key");
  return { prefix: m[1]!.toUpperCase(), number: Number(m[2]) };
}

async function getRowByKey(db: Db, key: string, includeDeleted = false): Promise<TicketRow> {
  const { prefix, number } = parseKey(key);
  const [row] = await rows<TicketRow>(
    db,
    `${SELECT_TICKET} WHERE p.key_prefix = ? AND t.number = ? AND t.deleted_at ${includeDeleted ? "IS NOT NULL" : "IS NULL"}`,
    [prefix, number],
  );
  if (!row) throw new HttpError(404, `Ticket ${key.toUpperCase()} not found`);
  return row;
}

async function getRowById(db: Db, id: number): Promise<TicketRow> {
  const [row] = await rows<TicketRow>(db, `${SELECT_TICKET} WHERE t.id = ? AND t.deleted_at IS NULL`, [id]);
  if (!row) throw new HttpError(404, "Ticket not found");
  return row;
}

async function assertUserExists(db: Db, id: number): Promise<User> {
  const [u] = await rows<User>(db, "SELECT id, email, name, role FROM users WHERE id = ?", [id]);
  if (!u) throw new HttpError(400, "Assignee does not exist");
  return u;
}

async function addEvent(
  db: Db,
  ticketId: number,
  actorId: number,
  field: string,
  oldValue: string | null,
  newValue: string | null,
) {
  const clip = (v: string | null) => (v === null ? null : v.slice(0, 255));
  await exec(
    db,
    "INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value) VALUES (?,?,?,?,?)",
    [ticketId, actorId, field, clip(oldValue), clip(newValue)],
  );
}

/** "@sam" resolves to the user whose email starts with "sam@". */
async function resolveMentions(db: Db, body: string): Promise<number[]> {
  const handles = [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[2]!.toLowerCase()))];
  if (!handles.length) return [];
  const found = await rows<{ id: number }>(db, "SELECT id FROM users WHERE LOWER(SUBSTRING_INDEX(email, '@', 1)) IN (?)", [handles]);
  return found.map((u) => u.id);
}

/* ---------------- Users & projects ---------------- */

export async function listUsers(): Promise<User[]> {
  return rows<User>(pool, "SELECT id, email, name, role FROM users ORDER BY name");
}

export async function listProjects(): Promise<Project[]> {
  return rows<Project>(pool, "SELECT id, key_prefix AS `key`, name FROM projects ORDER BY name");
}

export async function createProject(key: string, name: string): Promise<Project> {
  try {
    const r = await exec(pool, "INSERT INTO projects (key_prefix, name) VALUES (?, ?)", [key, name]);
    return { id: r.insertId, key, name };
  } catch (e: any) {
    if (e?.code === "ER_DUP_ENTRY") throw new HttpError(409, `A project with key ${key} already exists`);
    throw e;
  }
}

/* ---------------- Tickets ---------------- */

export async function createTicket(input: CreateTicketInput, reporterId: number): Promise<Ticket> {
  return txPublish(async (c, emit) => {
    const [proj] = await rows<{ id: number }>(c, "SELECT id FROM projects WHERE id = ? FOR UPDATE", [input.projectId]);
    if (!proj) throw new HttpError(404, "Project not found");
    if (input.assigneeId) await assertUserExists(c, input.assigneeId);

    // Atomically allocate the next per-project ticket number.
    await exec(c, "UPDATE projects SET ticket_seq = LAST_INSERT_ID(ticket_seq + 1) WHERE id = ?", [input.projectId]);
    const [{ n }] = await rows<{ n: number }>(c, "SELECT LAST_INSERT_ID() AS n");

    const r = await exec(
      c,
      `INSERT INTO tickets (project_id, number, title, description, type, priority, labels, reporter_id, assignee_id, due_date, sprint)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        input.projectId,
        n,
        input.title,
        input.description ?? "",
        input.type,
        input.priority,
        (input.labels ?? []).join(","),
        reporterId,
        input.assigneeId ?? null,
        input.dueDate ?? null,
        input.sprint ?? null,
      ],
    );
    await addEvent(c, r.insertId, reporterId, "created", null, null);
    const ticket = toTicket(await getRowById(c, r.insertId));
    if (input.assigneeId) await notify(c, [input.assigneeId], reporterId, r.insertId, "assigned", `${ticket.key} was assigned to you: ${ticket.title}`);
    emit({ type: "ticket.created", projectId: ticket.projectId, ticketKey: ticket.key, title: ticket.title, actorId: reporterId });
    return ticket;
  });
}

/** Runs `fn` in a transaction and publishes the events it emitted only after the commit succeeds. */
async function txPublish<T>(fn: (c: PoolConnection, emit: (e: ChangeEvent) => void) => Promise<T>): Promise<T> {
  const events: ChangeEvent[] = [];
  const result = await withTx((c) => fn(c, (e) => events.push(e)));
  for (const e of events) publish(e);
  return result;
}

export async function listTickets(q: ListQuery, user: AuthUser): Promise<Paginated<Ticket>> {
  const where: string[] = ["t.deleted_at IS NULL"];
  const params: unknown[] = [];

  if (q.sprint) (where.push("t.sprint = ?"), params.push(q.sprint));
  if (q.overdue) where.push("t.due_date < CURDATE() AND t.status <> 'DONE'");
  if (q.projectId) (where.push("t.project_id = ?"), params.push(q.projectId));
  if (q.status) (where.push("t.status = ?"), params.push(q.status));
  if (q.priority) (where.push("t.priority = ?"), params.push(q.priority));
  if (q.type) (where.push("t.type = ?"), params.push(q.type));
  if (q.assignee === "me") (where.push("t.assignee_id = ?"), params.push(user.id));
  else if (q.assignee === "none") where.push("t.assignee_id IS NULL");
  else if (q.assignee && /^\d+$/.test(q.assignee)) (where.push("t.assignee_id = ?"), params.push(Number(q.assignee)));
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push("(t.title LIKE ? OR t.description LIKE ? OR CONCAT(p.key_prefix, '-', t.number) LIKE ?)");
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const order = {
    updated: "t.updated_at DESC, t.id DESC",
    created: "t.created_at DESC, t.id DESC",
    priority: "FIELD(t.priority,'CRITICAL','HIGH','MEDIUM','LOW'), t.updated_at DESC",
  }[q.sort];

  const [{ total }] = await rows<{ total: number }>(
    pool,
    `SELECT COUNT(*) AS total FROM tickets t JOIN projects p ON p.id = t.project_id ${whereSql}`,
    params,
  );
  const list = await rows<TicketRow>(
    pool,
    `${SELECT_TICKET} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, q.pageSize, (q.page - 1) * q.pageSize],
  );
  return { items: list.map(toTicket), total, page: q.page, pageSize: q.pageSize };
}

export async function getTicketDetail(key: string): Promise<TicketDetail> {
  const row = await getRowByKey(pool, key);
  const comments = await rows<{ id: number; body: string; author_id: number; author_name: string; created_at: Date; edited_at: Date | null }>(
    pool,
    `SELECT c.id, c.body, c.author_id, u.name AS author_name, c.created_at, c.edited_at
     FROM comments c JOIN users u ON u.id = c.author_id
     WHERE c.ticket_id = ? ORDER BY c.created_at, c.id`,
    [row.id],
  );
  const events = await rows<{
    id: number; field: string; old_value: string | null; new_value: string | null;
    actor_id: number; actor_name: string; created_at: Date;
  }>(
    pool,
    `SELECT e.id, e.field, e.old_value, e.new_value, e.actor_id, u.name AS actor_name, e.created_at
     FROM ticket_events e JOIN users u ON u.id = e.actor_id
     WHERE e.ticket_id = ? ORDER BY e.created_at, e.id`,
    [row.id],
  );
  return {
    ...toTicket(row),
    comments: comments.map<Comment>((c) => ({
      id: c.id,
      body: c.body,
      author: { id: c.author_id, name: c.author_name },
      createdAt: c.created_at.toISOString(),
      editedAt: c.edited_at ? c.edited_at.toISOString() : null,
    })),
    links: await getLinks(row.id),
    events: events.map<TicketEvent>((e) => ({
      id: e.id,
      field: e.field,
      oldValue: e.old_value,
      newValue: e.new_value,
      actor: { id: e.actor_id, name: e.actor_name },
      createdAt: e.created_at.toISOString(),
    })),
  };
}

export async function updateTicket(key: string, input: UpdateTicketInput, actor: AuthUser): Promise<Ticket> {
  return txPublish(async (c, emit) => {
    const t = await getRowByKey(c, key);
    const sets: string[] = [];
    const vals: unknown[] = [];
    const changes: Array<[string, string | null, string | null]> = [];

    if (input.title !== undefined && input.title !== t.title) {
      sets.push("title = ?"); vals.push(input.title);
      changes.push(["title", t.title, input.title]);
    }
    if (input.description !== undefined && input.description !== t.description) {
      sets.push("description = ?"); vals.push(input.description);
      changes.push(["description", null, "edited"]);
    }
    if (input.type !== undefined && input.type !== t.type) {
      sets.push("type = ?"); vals.push(input.type);
      changes.push(["type", t.type, input.type]);
    }
    if (input.priority !== undefined && input.priority !== t.priority) {
      sets.push("priority = ?"); vals.push(input.priority);
      changes.push(["priority", t.priority, input.priority]);
    }
    if (input.labels !== undefined) {
      const next = input.labels.join(",");
      if (next !== t.labels) {
        sets.push("labels = ?"); vals.push(next);
        changes.push(["labels", t.labels || null, next || null]);
      }
    }
    if (input.assigneeId !== undefined && input.assigneeId !== t.assignee_id) {
      let newName: string | null = null;
      if (input.assigneeId !== null) newName = (await assertUserExists(c, input.assigneeId)).name;
      sets.push("assignee_id = ?"); vals.push(input.assigneeId);
      changes.push(["assignee", t.assignee_name, newName]);
    }
    if (input.dueDate !== undefined && input.dueDate !== t.due_date) {
      sets.push("due_date = ?"); vals.push(input.dueDate);
      changes.push(["due date", t.due_date, input.dueDate]);
    }
    if (input.sprint !== undefined && input.sprint !== t.sprint) {
      sets.push("sprint = ?"); vals.push(input.sprint);
      changes.push(["sprint", t.sprint, input.sprint]);
    }

    if (sets.length) {
      await exec(c, `UPDATE tickets SET ${sets.join(", ")} WHERE id = ?`, [...vals, t.id]);
      for (const [f, o, n] of changes) await addEvent(c, t.id, actor.id, f, o, n);
      if (input.assigneeId) {
        await notify(c, [input.assigneeId], actor.id, t.id, "assigned", `${t.key_prefix}-${t.number} was assigned to you: ${t.title}`);
      }
      emit({ type: "ticket.updated", projectId: t.project_id, ticketKey: `${t.key_prefix}-${t.number}`, title: t.title, actorId: actor.id });
    }
    return toTicket(await getRowById(c, t.id));
  });
}

export async function transitionTicket(key: string, to: Status, actor: AuthUser): Promise<Ticket> {
  return txPublish(async (c, emit) => {
    const t = await getRowByKey(c, key);
    if (t.status === to) return toTicket(t);
    if (!canTransition(t.status, to)) {
      throw new HttpError(
        400,
        `Can't move a ticket from ${STATUS_LABELS[t.status]} to ${STATUS_LABELS[to]}`,
      );
    }
    if (to === "DONE") {
      const open = await rows<{ k: string }>(
        c,
        `SELECT CONCAT(p.key_prefix, '-', b.number) AS k
         FROM ticket_links l JOIN tickets b ON b.id = l.source_id JOIN projects p ON p.id = b.project_id
         WHERE l.target_id = ? AND l.kind = 'BLOCKS' AND b.status <> 'DONE' AND b.deleted_at IS NULL`,
        [t.id],
      );
      if (open.length) throw new HttpError(409, `Blocked by ${open.map((o) => o.k).join(", ")}. Finish those first.`);
    }
    // Workflow rule: work in progress must have an owner. Claim it for the mover.
    if (to === "IN_PROGRESS" && t.assignee_id === null) {
      const [u] = await rows<{ name: string }>(c, "SELECT name FROM users WHERE id = ?", [actor.id]);
      await exec(c, "UPDATE tickets SET assignee_id = ? WHERE id = ?", [actor.id, t.id]);
      await addEvent(c, t.id, actor.id, "assignee", null, u?.name ?? null);
    }
    await exec(c, "UPDATE tickets SET status = ? WHERE id = ?", [to, t.id]);
    await addEvent(c, t.id, actor.id, "status", t.status, to);
    const tk = `${t.key_prefix}-${t.number}`;
    await notify(c, [t.reporter_id, t.assignee_id], actor.id, t.id, "status", `${tk} moved to ${STATUS_LABELS[to]}: ${t.title}`);
    emit({ type: "ticket.transitioned", projectId: t.project_id, ticketKey: tk, title: t.title, actorId: actor.id, data: { from: t.status, to } });
    return toTicket(await getRowById(c, t.id));
  });
}

export async function addComment(key: string, body: string, actor: AuthUser): Promise<Comment> {
  return txPublish(async (c, emit) => {
    const t = await getRowByKey(c, key);
    const r = await exec(c, "INSERT INTO comments (ticket_id, author_id, body) VALUES (?,?,?)", [t.id, actor.id, body]);
    const tk = `${t.key_prefix}-${t.number}`;
    const mentioned = await resolveMentions(c, body);
    await notify(c, mentioned, actor.id, t.id, "mention", `You were mentioned on ${tk}: ${t.title}`);
    await notify(c, [t.reporter_id, t.assignee_id].filter((id) => !mentioned.includes(id as number)), actor.id, t.id, "comment", `New comment on ${tk}: ${t.title}`);
    emit({ type: "comment.created", projectId: t.project_id, ticketKey: tk, title: t.title, actorId: actor.id });
    // Touch the ticket so it floats to the top of "recently updated".
    await exec(c, "UPDATE tickets SET updated_at = CURRENT_TIMESTAMP WHERE id = ?", [t.id]);
    const [row] = await rows<{ id: number; body: string; author_id: number; author_name: string; created_at: Date; edited_at: Date | null }>(
      c,
      `SELECT c.id, c.body, c.author_id, u.name AS author_name, c.created_at, c.edited_at
       FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
      [r.insertId],
    );
    return {
      id: row!.id,
      body: row!.body,
      author: { id: row!.author_id, name: row!.author_name },
      createdAt: row!.created_at.toISOString(),
      editedAt: null,
    };
  });
}

async function getCommentFor(db: Db, key: string, commentId: number) {
  const t = await getRowByKey(db, key);
  const [c] = await rows<{ id: number; author_id: number }>(db, "SELECT id, author_id FROM comments WHERE id = ? AND ticket_id = ?", [commentId, t.id]);
  if (!c) throw new HttpError(404, "Comment not found");
  return { t, c };
}

export async function editComment(key: string, commentId: number, body: string, actor: AuthUser): Promise<void> {
  const { t, c } = await getCommentFor(pool, key, commentId);
  if (c.author_id !== actor.id) throw new HttpError(403, "Only the author can edit a comment");
  await exec(pool, "UPDATE comments SET body = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?", [body, c.id]);
  publish({ type: "comment.created", projectId: t.project_id, ticketKey: key.toUpperCase(), actorId: actor.id });
}

export async function deleteComment(key: string, commentId: number, actor: AuthUser): Promise<void> {
  const { t, c } = await getCommentFor(pool, key, commentId);
  if (actor.role !== "ADMIN" && c.author_id !== actor.id) throw new HttpError(403, "Only the author or an admin can delete a comment");
  await exec(pool, "DELETE FROM comments WHERE id = ?", [c.id]);
  publish({ type: "comment.created", projectId: t.project_id, ticketKey: key.toUpperCase(), actorId: actor.id });
}

export async function deleteTicket(key: string, actor: AuthUser): Promise<void> {
  const t = await getRowByKey(pool, key);
  if (actor.role !== "ADMIN" && actor.id !== t.reporter_id) {
    throw new HttpError(403, "Only the reporter or an admin can delete a ticket");
  }
  await exec(pool, "UPDATE tickets SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", [t.id]);
  publish({ type: "ticket.deleted", projectId: t.project_id, ticketKey: key.toUpperCase(), title: t.title, actorId: actor.id });
}

export async function restoreTicket(key: string, actor: AuthUser): Promise<Ticket> {
  const t = await getRowByKey(pool, key, true);
  if (actor.role !== "ADMIN" && actor.id !== t.reporter_id) throw new HttpError(403, "Only the reporter or an admin can restore a ticket");
  await exec(pool, "UPDATE tickets SET deleted_at = NULL WHERE id = ?", [t.id]);
  publish({ type: "ticket.restored", projectId: t.project_id, ticketKey: key.toUpperCase(), title: t.title, actorId: actor.id });
  return toTicket(await getRowById(pool, t.id));
}

/* ---------------- Links (blocks, parent, duplicates) ---------------- */

async function getLinks(ticketId: number): Promise<TicketLink[]> {
  const list = await rows<{
    id: number; kind: LinkKind; source_id: number; target_id: number;
    other_key: string; other_title: string; other_status: Status;
  }>(
    pool,
    `SELECT l.id, l.kind, l.source_id, l.target_id,
            CONCAT(p.key_prefix, '-', o.number) AS other_key, o.title AS other_title, o.status AS other_status
     FROM ticket_links l
     JOIN tickets o ON o.id = IF(l.source_id = ?, l.target_id, l.source_id)
     JOIN projects p ON p.id = o.project_id
     WHERE (l.source_id = ? OR l.target_id = ?) AND o.deleted_at IS NULL
     ORDER BY l.id`,
    [ticketId, ticketId, ticketId],
  );
  return list.map((l) => ({
    id: l.id,
    kind: l.kind,
    direction: l.source_id === ticketId ? "out" : "in",
    ticket: { key: l.other_key, title: l.other_title, status: l.other_status },
  }));
}

export async function addLink(key: string, kind: LinkKind, targetKey: string, actor: AuthUser): Promise<TicketLink[]> {
  return txPublish(async (c, emit) => {
    const a = await getRowByKey(c, key);
    const b = await getRowByKey(c, targetKey);
    if (a.id === b.id) throw new HttpError(400, "A ticket cannot link to itself");
    // The reverse of an existing link would be a contradiction (A blocks B while B blocks A).
    const [reverse] = await rows(c, "SELECT 1 FROM ticket_links WHERE source_id = ? AND target_id = ? AND kind = ?", [b.id, a.id, kind]);
    if (reverse) throw new HttpError(409, `${targetKey.toUpperCase()} already has this relation the other way round`);
    try {
      await exec(c, "INSERT INTO ticket_links (source_id, target_id, kind) VALUES (?,?,?)", [a.id, b.id, kind]);
    } catch (e: any) {
      if (e?.code === "ER_DUP_ENTRY") throw new HttpError(409, "That relation already exists");
      throw e;
    }
    await addEvent(c, a.id, actor.id, "link", null, `${LINK_LABELS[kind].out} ${targetKey.toUpperCase()}`);
    emit({ type: "ticket.updated", projectId: a.project_id, ticketKey: key.toUpperCase(), actorId: actor.id });
    return getLinks(a.id);
  });
}

export async function removeLink(key: string, linkId: number, actor: AuthUser): Promise<TicketLink[]> {
  const t = await getRowByKey(pool, key);
  const r = await exec(pool, "DELETE FROM ticket_links WHERE id = ? AND (source_id = ? OR target_id = ?)", [linkId, t.id, t.id]);
  if (!r.affectedRows) throw new HttpError(404, "Relation not found");
  await addEvent(pool, t.id, actor.id, "link", "removed", null);
  publish({ type: "ticket.updated", projectId: t.project_id, ticketKey: key.toUpperCase(), actorId: actor.id });
  return getLinks(t.id);
}

export type { PoolConnection };

export async function getTicketByKey(key: string): Promise<Ticket> {
  return toTicket(await getRowByKey(pool, key));
}
