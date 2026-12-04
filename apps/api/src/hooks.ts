import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { exec, rows, pool, type Db } from "./db";
import { sendMail } from "./mail";

/** Something that changed. Fans out to live clients (SSE) and to webhooks. */
export interface ChangeEvent {
  type: "ticket.created" | "ticket.updated" | "ticket.transitioned" | "ticket.deleted" | "ticket.restored" | "comment.created";
  projectId: number;
  ticketKey: string;
  title?: string;
  actorId?: number;
  data?: Record<string, unknown>;
}

export const bus = new EventEmitter();
bus.setMaxListeners(0);

export function publish(e: ChangeEvent): void {
  bus.emit("change", e);
  void deliverWebhooks(e).catch((err) => console.error("webhook dispatch failed:", err.message));
}

async function deliverWebhooks(e: ChangeEvent) {
  const hooks = await rows<{ id: number; url: string; secret: string }>(
    pool,
    "SELECT id, url, secret FROM webhooks WHERE active = 1 AND (project_id IS NULL OR project_id = ?)",
    [e.projectId],
  );
  if (!hooks.length) return;
  const body = JSON.stringify({ ...e, at: new Date().toISOString() });
  await Promise.allSettled(
    hooks.map(async (h) => {
      const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "Ticketing-Webhook" };
      if (h.secret) headers["X-Ticketing-Signature"] = "sha256=" + crypto.createHmac("sha256", h.secret).update(body).digest("hex");
      const res = await fetch(h.url, { method: "POST", headers, body, signal: AbortSignal.timeout(5000) });
      if (!res.ok) console.warn(`webhook ${h.id} answered ${res.status}`);
    }),
  );
}

/**
 * In-app notification (and an email when SMTP is configured) for each user,
 * never for the person who did the thing.
 */
export async function notify(
  db: Db,
  userIds: Array<number | null | undefined>,
  actorId: number,
  ticketId: number,
  kind: "assigned" | "mention" | "status" | "comment",
  message: string,
): Promise<void> {
  const targets = [...new Set(userIds.filter((id): id is number => !!id && id !== actorId))];
  if (!targets.length) return;
  const text = message.slice(0, 255);
  for (const uid of targets) {
    await exec(db, "INSERT INTO notifications (user_id, actor_id, ticket_id, kind, message) VALUES (?,?,?,?,?)", [
      uid, actorId, ticketId, kind, text,
    ]);
  }
  const emails = await rows<{ email: string }>(db, "SELECT email FROM users WHERE id IN (?)", [targets]);
  for (const { email } of emails) void sendMail(email, text, text);
}
