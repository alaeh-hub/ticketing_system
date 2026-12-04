import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import {
  STATUSES,
  type ActivityItem,
  type ApiToken,
  type Notification,
  type Status,
  type Webhook,
  type WorkloadRow,
} from "@ticketing/shared";
import type { z } from "zod";
import type { bulkSchema, importSchema } from "@ticketing/shared";
import { sha256, type AuthUser } from "./auth";
import { config } from "./config";
import { exec, rows, pool } from "./db";
import { HttpError } from "./http";
import { sendMail } from "./mail";
import * as svc from "./service";

/* ---------------- Notifications ---------------- */

export async function listNotifications(userId: number): Promise<{ items: Notification[]; unread: number }> {
  const list = await rows<{
    id: number; kind: string; message: string; read_at: Date | null; created_at: Date;
    actor_id: number | null; actor_name: string | null; ticket_key: string | null;
  }>(
    pool,
    `SELECT n.id, n.kind, n.message, n.read_at, n.created_at, n.actor_id, a.name AS actor_name,
            IF(t.id IS NULL, NULL, CONCAT(p.key_prefix, '-', t.number)) AS ticket_key
     FROM notifications n
     LEFT JOIN users a ON a.id = n.actor_id
     LEFT JOIN tickets t ON t.id = n.ticket_id
     LEFT JOIN projects p ON p.id = t.project_id
     WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 50`,
    [userId],
  );
  const [{ unread }] = await rows<{ unread: number }>(
    pool,
    "SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND read_at IS NULL",
    [userId],
  );
  return {
    unread,
    items: list.map((n) => ({
      id: n.id,
      kind: n.kind,
      message: n.message,
      ticketKey: n.ticket_key,
      actor: n.actor_id ? { id: n.actor_id, name: n.actor_name ?? "" } : null,
      read: n.read_at !== null,
      createdAt: n.created_at.toISOString(),
    })),
  };
}

export async function markNotificationsRead(userId: number, id?: number): Promise<void> {
  if (id) await exec(pool, "UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND read_at IS NULL", [id, userId]);
  else await exec(pool, "UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ? AND read_at IS NULL", [userId]);
}

/* ---------------- Activity and workload ---------------- */

export async function activity(projectId: number): Promise<ActivityItem[]> {
  const list = await rows<{
    id: number; ticket_key: string; title: string; field: string; old_value: string | null;
    new_value: string | null; actor_id: number; actor_name: string; created_at: Date;
  }>(
    pool,
    `SELECT e.id, CONCAT(p.key_prefix, '-', t.number) AS ticket_key, t.title, e.field, e.old_value, e.new_value,
            e.actor_id, u.name AS actor_name, e.created_at
     FROM ticket_events e
     JOIN tickets t ON t.id = e.ticket_id AND t.deleted_at IS NULL
     JOIN projects p ON p.id = t.project_id
     JOIN users u ON u.id = e.actor_id
     WHERE t.project_id = ? ORDER BY e.id DESC LIMIT 100`,
    [projectId],
  );
  return list.map((e) => ({
    id: e.id,
    ticketKey: e.ticket_key,
    ticketTitle: e.title,
    field: e.field,
    oldValue: e.old_value,
    newValue: e.new_value,
    actor: { id: e.actor_id, name: e.actor_name },
    createdAt: e.created_at.toISOString(),
  }));
}

export async function workload(projectId: number): Promise<WorkloadRow[]> {
  const list = await rows<{ assignee_id: number | null; name: string | null; status: Status; n: number; overdue: number }>(
    pool,
    `SELECT t.assignee_id, u.name, t.status, COUNT(*) AS n,
            SUM(t.due_date IS NOT NULL AND t.due_date < CURDATE() AND t.status <> 'DONE') AS overdue
     FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id
     WHERE t.project_id = ? AND t.deleted_at IS NULL
     GROUP BY t.assignee_id, u.name, t.status`,
    [projectId],
  );
  const byUser = new Map<number | null, WorkloadRow>();
  for (const r of list) {
    let row = byUser.get(r.assignee_id);
    if (!row) {
      row = {
        user: r.assignee_id ? { id: r.assignee_id, name: r.name ?? "" } : null,
        counts: Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>,
        overdue: 0,
      };
      byUser.set(r.assignee_id, row);
    }
    row.counts[r.status] += Number(r.n);
    row.overdue += Number(r.overdue);
  }
  const open = (r: WorkloadRow) => r.counts.OPEN + r.counts.IN_PROGRESS + r.counts.IN_REVIEW;
  return [...byUser.values()].sort((a, b) => open(b) - open(a));
}

/* ---------------- CSV export / import ---------------- */

/** Cells starting with = + - @ are prefixed so spreadsheets do not run them as formulas. */
function csvCell(v: string | null | undefined): string {
  let s = v ?? "";
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportCsv(projectId: number, user: AuthUser): Promise<string> {
  const { items } = await svc.listTickets(
    { projectId, sort: "created", page: 1, pageSize: 200 } as Parameters<typeof svc.listTickets>[0],
    user,
  );
  const head = ["key", "title", "description", "type", "status", "priority", "assignee", "labels", "due_date", "sprint", "created_at"];
  const lines = items.map((t) =>
    [t.key, t.title, t.description, t.type, t.status, t.priority, t.assignee?.name, t.labels.join(";"), t.dueDate, t.sprint, t.createdAt]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

export async function importTickets(input: z.infer<typeof importSchema>, user: AuthUser) {
  const created: string[] = [];
  const failed: Array<{ row: number; error: string }> = [];
  for (const [i, r] of input.rows.entries()) {
    try {
      const t = await svc.createTicket({ projectId: input.projectId, ...r, labels: r.labels ?? [] }, user.id);
      created.push(t.key);
    } catch (e) {
      failed.push({ row: i + 1, error: e instanceof Error ? e.message : "Failed" });
    }
  }
  return { created, failed };
}

/* ---------------- Bulk actions ---------------- */

export async function bulk(input: z.infer<typeof bulkSchema>, actor: AuthUser) {
  const ok: string[] = [];
  const failed: Array<{ key: string; error: string }> = [];
  for (const key of input.keys) {
    try {
      const a = input.action;
      if ("status" in a) await svc.transitionTicket(key, a.status, actor);
      else if ("assigneeId" in a) await svc.updateTicket(key, { assigneeId: a.assigneeId }, actor);
      else if ("priority" in a) await svc.updateTicket(key, { priority: a.priority }, actor);
      else {
        const t = await svc.getTicketByKey(key);
        const labels = [...new Set([...t.labels, a.addLabel.toLowerCase()])].slice(0, 10);
        await svc.updateTicket(key, { labels }, actor);
      }
      ok.push(key);
    } catch (e) {
      failed.push({ key, error: e instanceof Error ? e.message : "Failed" });
    }
  }
  return { ok, failed };
}

/* ---------------- Profile and passwords ---------------- */

export async function updateProfile(userId: number, name: string) {
  await exec(pool, "UPDATE users SET name = ? WHERE id = ?", [name, userId]);
}

export async function changePassword(userId: number, current: string, next: string) {
  const [u] = await rows<{ password_hash: string }>(pool, "SELECT password_hash FROM users WHERE id = ?", [userId]);
  if (!u || !(await bcrypt.compare(current, u.password_hash))) throw new HttpError(400, "Current password is incorrect");
  await exec(pool, "UPDATE users SET password_hash = ? WHERE id = ?", [await bcrypt.hash(next, 10), userId]);
}

/** Always succeeds from the caller's view, so the endpoint cannot be used to discover accounts. */
export async function requestPasswordReset(email: string): Promise<string | null> {
  const [u] = await rows<{ id: number }>(pool, "SELECT id FROM users WHERE email = ?", [email]);
  if (!u) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  await exec(pool, "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?,?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))", [u.id, sha256(token)]);
  const link = `${config.appUrl}/?reset=${token}`;
  void sendMail(email, "Reset your BOSS Tickets password", `Open this link within one hour to choose a new password:\n\n${link}\n\nIf you did not ask for this, ignore this email.`);
  if (!config.isProd && !config.smtpUrl) console.log(`[password reset] ${email}: ${link}`);
  return link;
}

export async function resetPassword(token: string, password: string) {
  const [r] = await rows<{ id: number; user_id: number }>(
    pool,
    "SELECT id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()",
    [sha256(token)],
  );
  if (!r) throw new HttpError(400, "This reset link is invalid or has expired");
  await exec(pool, "UPDATE users SET password_hash = ? WHERE id = ?", [await bcrypt.hash(password, 10), r.user_id]);
  await exec(pool, "UPDATE password_resets SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND used_at IS NULL", [r.user_id]);
}

/* ---------------- API tokens ---------------- */

export async function listTokens(userId: number): Promise<ApiToken[]> {
  const list = await rows<{ id: number; name: string; prefix: string; last_used_at: Date | null; created_at: Date }>(
    pool,
    "SELECT id, name, prefix, last_used_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC",
    [userId],
  );
  return list.map((t) => ({
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    lastUsedAt: t.last_used_at ? t.last_used_at.toISOString() : null,
    createdAt: t.created_at.toISOString(),
  }));
}

/** The plaintext token is returned once; only its hash is stored. */
export async function createToken(userId: number, name: string): Promise<{ token: string; id: number }> {
  const token = "tkt_" + crypto.randomBytes(24).toString("base64url");
  const r = await exec(pool, "INSERT INTO api_tokens (user_id, name, prefix, token_hash) VALUES (?,?,?,?)", [userId, name, token.slice(0, 10), sha256(token)]);
  return { token, id: r.insertId };
}

export async function revokeToken(userId: number, id: number) {
  const r = await exec(pool, "DELETE FROM api_tokens WHERE id = ? AND user_id = ?", [id, userId]);
  if (!r.affectedRows) throw new HttpError(404, "Token not found");
}

/* ---------------- Webhooks ---------------- */

export async function listWebhooks(): Promise<Webhook[]> {
  const list = await rows<{ id: number; url: string; project_id: number | null; active: number }>(pool, "SELECT id, url, project_id, active FROM webhooks ORDER BY id");
  return list.map((w) => ({ id: w.id, url: w.url, projectId: w.project_id, active: !!w.active }));
}

export async function createWebhook(url: string, secret: string, projectId: number | null): Promise<Webhook> {
  if (!/^https?:\/\//i.test(url)) throw new HttpError(400, "Webhook URL must be http or https");
  const r = await exec(pool, "INSERT INTO webhooks (url, secret, project_id) VALUES (?,?,?)", [url, secret, projectId]);
  return { id: r.insertId, url, projectId, active: true };
}

export async function deleteWebhook(id: number) {
  const r = await exec(pool, "DELETE FROM webhooks WHERE id = ?", [id]);
  if (!r.affectedRows) throw new HttpError(404, "Webhook not found");
}

/* ---------------- GitHub: link commits and pull requests to tickets ---------------- */

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g;
const FIX_RE = /\b(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)\s+([A-Z][A-Z0-9]{1,9}-\d+)\b/gi;

export function verifyGithubSignature(raw: Buffer | undefined, header: string | undefined): boolean {
  if (!config.githubSecret || !raw || !header) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", config.githubSecret).update(raw).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function actorFor(email: string | undefined): Promise<AuthUser> {
  if (email) {
    const [u] = await rows<{ id: number; role: AuthUser["role"] }>(pool, "SELECT id, role FROM users WHERE email = ?", [email.toLowerCase()]);
    if (u) return u;
  }
  const [admin] = await rows<{ id: number; role: AuthUser["role"] }>(pool, "SELECT id, role FROM users WHERE role = 'ADMIN' ORDER BY id LIMIT 1");
  if (!admin) throw new HttpError(500, "No admin user to attribute this to");
  return admin;
}

/** Move a ticket forward one stage at a time until it reaches `target` (or cannot go further). */
async function advance(key: string, target: Status, actor: AuthUser) {
  const order: Status[] = ["OPEN", "IN_PROGRESS", "IN_REVIEW", "DONE"];
  const t = await svc.getTicketByKey(key);
  for (let i = order.indexOf(t.status) + 1; i <= order.indexOf(target); i++) {
    await svc.transitionTicket(key, order[i]!, actor);
  }
}

export async function handleGithubEvent(event: string, payload: any): Promise<{ touched: string[] }> {
  const touched = new Set<string>();
  const safe = async (fn: () => Promise<unknown>, key: string) => {
    try {
      await fn();
      touched.add(key);
    } catch (e) {
      console.warn(`github link skipped for ${key}: ${(e as Error).message}`);
    }
  };

  if (event === "push") {
    const repo = payload?.repository?.full_name ?? "repo";
    for (const c of payload?.commits ?? []) {
      const msg: string = String(c.message ?? "");
      const actor = await actorFor(c.author?.email);
      const fixes = new Set([...msg.matchAll(FIX_RE)].map((m) => m[1]!.toUpperCase()));
      for (const key of new Set([...msg.matchAll(KEY_RE)].map((m) => m[1]!.toUpperCase()))) {
        await safe(async () => {
          await svc.addComment(key, `Commit ${String(c.id).slice(0, 7)} in ${repo}: ${msg.split("\n")[0]}`, actor);
          if (fixes.has(key)) await advance(key, "IN_REVIEW", actor);
        }, key);
      }
    }
  } else if (event === "pull_request") {
    const pr = payload?.pull_request;
    const title: string = `${pr?.title ?? ""} ${pr?.head?.ref ?? ""}`;
    const actor = await actorFor(pr?.user?.email);
    for (const key of new Set([...title.matchAll(KEY_RE)].map((m) => m[1]!.toUpperCase()))) {
      await safe(async () => {
        if (payload.action === "opened" || payload.action === "reopened") await advance(key, "IN_REVIEW", actor);
        if (payload.action === "closed" && pr?.merged) await advance(key, "DONE", actor);
      }, key);
    }
  }
  return { touched: [...touched] };
}
