import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app";
import { migrate } from "../src/migrate";
import { pool } from "../src/db";

let server: Server;
let base = "";
let token = "";
let otherToken = "";
let projectId = 0;
const run = Date.now();

async function call(method: string, path: string, body?: unknown, tok: string | null = token) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  await migrate();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const a = await call("POST", "/api/auth/register", { email: `a${run}@test.dev`, name: "Alice", password: "password123" }, null);
  assert.equal(a.status, 201);
  token = a.body.token;
  const b = await call("POST", "/api/auth/register", { email: `b${run}@test.dev`, name: "Bob", password: "password123" }, null);
  otherToken = b.body.token;

  const projects = await call("GET", "/api/projects");
  projectId = projects.body[0].id;
});

after(async () => {
  server.close();
  await pool.end();
});

describe("auth", () => {
  it("rejects requests without a token", async () => {
    const r = await call("GET", "/api/tickets", undefined, null);
    assert.equal(r.status, 401);
  });
  it("logs in and returns the current user", async () => {
    const l = await call("POST", "/api/auth/login", { email: `a${run}@test.dev`, password: "password123" }, null);
    assert.equal(l.status, 200);
    const m = await call("GET", "/api/auth/me", undefined, l.body.token);
    assert.equal(m.body.name, "Alice");
  });
  it("rejects a wrong password and duplicate emails", async () => {
    const l = await call("POST", "/api/auth/login", { email: `a${run}@test.dev`, password: "nope-nope" }, null);
    assert.equal(l.status, 401);
    const d = await call("POST", "/api/auth/register", { email: `a${run}@test.dev`, name: "Dup", password: "password123" }, null);
    assert.equal(d.status, 409);
  });
  it("validates registration input", async () => {
    const r = await call("POST", "/api/auth/register", { email: "bad", name: "", password: "x" }, null);
    assert.equal(r.status, 400);
  });
});

describe("tickets", () => {
  let key = "";

  it("creates a ticket with an auto-incremented key", async () => {
    const a = await call("POST", "/api/tickets", { projectId, title: "First ticket", labels: ["Auth", "auth", "ui"] });
    assert.equal(a.status, 201);
    assert.match(a.body.key, /^[A-Z]+-\d+$/);
    assert.deepEqual(a.body.labels, ["auth", "ui"]); // normalised + de-duplicated
    assert.equal(a.body.status, "OPEN");
    const b = await call("POST", "/api/tickets", { projectId, title: "Second ticket" });
    assert.equal(b.body.number, a.body.number + 1);
    key = a.body.key;
  });

  it("rejects an invalid ticket", async () => {
    const r = await call("POST", "/api/tickets", { projectId, title: "x" });
    assert.equal(r.status, 400);
  });

  it("enforces the workflow state machine", async () => {
    const bad = await call("POST", `/api/tickets/${key}/transition`, { status: "DONE" });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Can't move/);

    const ok = await call("POST", `/api/tickets/${key}/transition`, { status: "IN_PROGRESS" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.status, "IN_PROGRESS");
    assert.equal(ok.body.assignee.name, "Alice"); // auto-claimed

    await call("POST", `/api/tickets/${key}/transition`, { status: "IN_REVIEW" });
    const done = await call("POST", `/api/tickets/${key}/transition`, { status: "DONE" });
    assert.equal(done.body.status, "DONE");
    const reopen = await call("POST", `/api/tickets/${key}/transition`, { status: "OPEN" });
    assert.equal(reopen.body.status, "OPEN");
  });

  it("updates fields and writes an audit trail", async () => {
    const u = await call("PATCH", `/api/tickets/${key}`, { priority: "CRITICAL", title: "Renamed ticket" });
    assert.equal(u.status, 200);
    assert.equal(u.body.priority, "CRITICAL");
    const d = await call("GET", `/api/tickets/${key}`);
    const fields = d.body.events.map((e: any) => e.field);
    assert.ok(fields.includes("created"));
    assert.ok(fields.includes("priority"));
    assert.ok(fields.includes("status"));
    const pri = d.body.events.find((e: any) => e.field === "priority");
    assert.equal(pri.oldValue, "MEDIUM");
    assert.equal(pri.newValue, "CRITICAL");
  });

  it("adds comments", async () => {
    const c = await call("POST", `/api/tickets/${key}/comments`, { body: "Looking into it" });
    assert.equal(c.status, 201);
    const d = await call("GET", `/api/tickets/${key}`);
    assert.equal(d.body.comments.length, 1);
    assert.equal(d.body.comments[0].author.name, "Alice");
  });

  it("filters, searches and paginates", async () => {
    const byPri = await call("GET", `/api/tickets?projectId=${projectId}&priority=CRITICAL`);
    assert.ok(byPri.body.items.some((t: any) => t.key === key));
    assert.ok(byPri.body.items.every((t: any) => t.priority === "CRITICAL"));

    const search = await call("GET", `/api/tickets?q=${encodeURIComponent("Renamed ticket")}`);
    assert.ok(search.body.items.some((t: any) => t.key === key));

    const byKey = await call("GET", `/api/tickets?q=${encodeURIComponent(key)}`);
    assert.ok(byKey.body.items.some((t: any) => t.key === key));

    const mine = await call("GET", "/api/tickets?assignee=me");
    assert.ok(mine.body.items.every((t: any) => t.assignee?.name === "Alice"));

    const page = await call("GET", `/api/tickets?projectId=${projectId}&pageSize=1`);
    assert.equal(page.body.items.length, 1);
    assert.ok(page.body.total >= 2);
  });

  it("returns 404 for unknown tickets and 400 for bad keys", async () => {
    assert.equal((await call("GET", "/api/tickets/ZZZ-999999")).status, 404);
    assert.equal((await call("GET", "/api/tickets/not-a-key!")).status, 400);
  });

  it("only lets the reporter or an admin delete", async () => {
    const t = await call("POST", "/api/tickets", { projectId, title: "To be deleted" });
    const forbidden = await call("DELETE", `/api/tickets/${t.body.key}`, undefined, otherToken);
    assert.equal(forbidden.status, 403);
    const ok = await call("DELETE", `/api/tickets/${t.body.key}`);
    assert.equal(ok.status, 204);
    assert.equal((await call("GET", `/api/tickets/${t.body.key}`)).status, 404);
  });
});
