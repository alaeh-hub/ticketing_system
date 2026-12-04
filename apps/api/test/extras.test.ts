import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { migrate } from "../src/migrate";
import { exec, pool } from "../src/db";

let server: Server;
let base = "";
let token = "";
let bobToken = "";
let bobId = 0;
let projectId = 0;
const run = Date.now();

async function call(method: string, path: string, body?: unknown, tok: string | null = token) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* csv or plain text */ }
  return { status: res.status, body: parsed };
}

const mkTicket = async (title: string, extra: object = {}) =>
  (await call("POST", "/api/tickets", { projectId, title, ...extra })).body;

before(async () => {
  await migrate();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const a = await call("POST", "/api/auth/register", { email: `ax${run}@test.dev`, name: "Ada X", password: "password123" }, null);
  token = a.body.token;
  const b = await call("POST", "/api/auth/register", { email: `bob${run}@test.dev`, name: "Bob X", password: "password123" }, null);
  bobToken = b.body.token;
  bobId = b.body.user.id;
  // Own project, so this file never disturbs ticket numbering in the other test file.
  projectId = (await exec(pool, "INSERT INTO projects (key_prefix, name) VALUES (?, ?)", ["X" + String(run).slice(-7), "Extras test"])).insertId;
});

after(async () => {
  server.close();
  await pool.end();
});

describe("relations", () => {
  it("blocks a ticket from finishing while a blocker is open", async () => {
    const blocker = await mkTicket("Blocker ticket");
    const blocked = await mkTicket("Blocked ticket");
    const link = await call("POST", `/api/tickets/${blocker.key}/links`, { kind: "BLOCKS", target: blocked.key });
    assert.equal(link.status, 201);
    const reverse = await call("POST", `/api/tickets/${blocked.key}/links`, { kind: "BLOCKS", target: blocker.key });
    assert.equal(reverse.status, 409);

    for (const s of ["IN_PROGRESS", "IN_REVIEW"]) await call("POST", `/api/tickets/${blocked.key}/transition`, { status: s });
    const done = await call("POST", `/api/tickets/${blocked.key}/transition`, { status: "DONE" });
    assert.equal(done.status, 409);
    assert.match(done.body.error, new RegExp(blocker.key));

    const detail = await call("GET", `/api/tickets/${blocked.key}`);
    assert.equal(detail.body.links[0].direction, "in");
  });
});

describe("comments and notifications", () => {
  it("notifies a mentioned user and lets the author edit and delete", async () => {
    const t = await mkTicket("Mention me");
    const c = await call("POST", `/api/tickets/${t.key}/comments`, { body: `ping @bob${run} please look` });
    assert.equal(c.status, 201);

    const n = await call("GET", "/api/notifications", undefined, bobToken);
    assert.ok(n.body.unread >= 1);
    assert.ok(n.body.items.some((i: any) => i.kind === "mention" && i.ticketKey === t.key));
    await call("POST", "/api/notifications/read", {}, bobToken);
    assert.equal((await call("GET", "/api/notifications", undefined, bobToken)).body.unread, 0);

    assert.equal((await call("PATCH", `/api/tickets/${t.key}/comments/${c.body.id}`, { body: "edited" }, bobToken)).status, 403);
    assert.equal((await call("PATCH", `/api/tickets/${t.key}/comments/${c.body.id}`, { body: "edited" })).status, 200);
    const detail = await call("GET", `/api/tickets/${t.key}`);
    assert.equal(detail.body.comments[0].body, "edited");
    assert.ok(detail.body.comments[0].editedAt);
    assert.equal((await call("DELETE", `/api/tickets/${t.key}/comments/${c.body.id}`)).status, 204);
  });

  it("notifies a new assignee but never the actor", async () => {
    const t = await mkTicket("Assign me", { assigneeId: bobId });
    const n = await call("GET", "/api/notifications", undefined, bobToken);
    assert.ok(n.body.items.some((i: any) => i.kind === "assigned" && i.ticketKey === t.key));
    const mine = await call("GET", "/api/notifications");
    assert.ok(!mine.body.items.some((i: any) => i.ticketKey === t.key));
  });
});

describe("soft delete", () => {
  it("hides a deleted ticket and restores it", async () => {
    const t = await mkTicket("Delete then undo");
    assert.equal((await call("DELETE", `/api/tickets/${t.key}`)).status, 204);
    assert.equal((await call("GET", `/api/tickets/${t.key}`)).status, 404);
    assert.equal((await call("POST", `/api/tickets/${t.key}/restore`)).status, 200);
    assert.equal((await call("GET", `/api/tickets/${t.key}`)).status, 200);
  });
});

describe("due dates, bulk, csv, import", () => {
  it("stores a due date and finds overdue tickets", async () => {
    const t = await mkTicket("Late one", { dueDate: "2020-01-01", sprint: `s${run}` });
    assert.equal(t.dueDate, "2020-01-01");
    const list = await call("GET", `/api/tickets?projectId=${projectId}&overdue=1&sprint=s${run}`);
    assert.equal(list.body.items.length, 1);
    const bad = await call("PATCH", `/api/tickets/${t.key}`, { dueDate: "tomorrow" });
    assert.equal(bad.status, 400);
  });

  it("applies a bulk action and reports failures per ticket", async () => {
    const a = await mkTicket("Bulk A");
    const b = await mkTicket("Bulk B");
    const r = await call("POST", "/api/tickets/bulk", { keys: [a.key, b.key, "NOPE-999"], action: { priority: "HIGH" } });
    assert.deepEqual(r.body.ok.sort(), [a.key, b.key].sort());
    assert.equal(r.body.failed.length, 1);
    assert.equal((await call("GET", `/api/tickets/${a.key}`)).body.priority, "HIGH");
  });

  it("exports CSV with formula cells neutralised, and imports rows", async () => {
    await mkTicket("=HYPERLINK(\"http://x\")");
    const res = await fetch(`${base}/api/projects/${projectId}/export.csv`, { headers: { Authorization: `Bearer ${token}` } });
    const csv = await res.text();
    assert.equal(res.headers.get("content-type"), "text/csv; charset=utf-8");
    assert.ok(csv.startsWith("key,title,"));
    assert.ok(csv.includes("'=HYPERLINK"));

    const imp = await call("POST", "/api/tickets/import", { projectId, rows: [{ title: "Imported one" }, { title: "Imported two", priority: "HIGH" }] });
    assert.equal(imp.body.created.length, 2);
    const invalid = await call("POST", "/api/tickets/import", { projectId, rows: [{ title: "x" }] });
    assert.equal(invalid.status, 400); // nothing is created when any row is invalid
  });
});

describe("tokens and password reset", () => {
  it("authenticates with a personal API token until it is revoked", async () => {
    const created = await call("POST", "/api/tokens", { name: "ci" });
    assert.match(created.body.token, /^tkt_/);
    assert.equal((await call("GET", "/api/auth/me", undefined, created.body.token)).status, 200);
    assert.equal((await call("DELETE", `/api/tokens/${created.body.id}`)).status, 204);
    assert.equal((await call("GET", "/api/auth/me", undefined, created.body.token)).status, 401);
  });

  it("resets a password with a one-time link and never reveals unknown emails", async () => {
    const unknown = await call("POST", "/api/auth/forgot", { email: `nobody${run}@test.dev` }, null);
    assert.equal(unknown.status, 202);
    const { requestPasswordReset } = await import("../src/extras");
    const link = await requestPasswordReset(`bob${run}@test.dev`);
    const reset = new URL(link!).searchParams.get("reset")!;
    assert.equal((await call("POST", "/api/auth/reset", { token: reset, password: "newpassword1" }, null)).status, 200);
    assert.equal((await call("POST", "/api/auth/reset", { token: reset, password: "another-one-1" }, null)).status, 400);
    const login = await call("POST", "/api/auth/login", { email: `bob${run}@test.dev`, password: "newpassword1" }, null);
    assert.equal(login.status, 200);
  });

  it("rate limits repeated failed logins", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await call("POST", "/api/auth/login", { email: `rl${run}@test.dev`, password: "wrong-password" }, null)).status;
    }
    assert.equal(last, 429);
  });
});

describe("live updates", () => {
  it("streams ticket changes over server-sent events", async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/events?token=${token}`, { signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body!.getReader();
    await reader.read(); // the retry hint
    const t = await mkTicket("Streamed change");
    const chunk = new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    assert.ok(chunk.includes(t.key));
    assert.equal((await fetch(`${base}/api/events?token=bad`)).status, 401);
  });
});
