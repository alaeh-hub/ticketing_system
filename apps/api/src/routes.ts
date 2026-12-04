import { Router } from "express";
import bcrypt from "bcryptjs";
import {
  bulkSchema,
  commentSchema,
  forgotSchema,
  importSchema,
  linkSchema,
  passwordSchema,
  profileSchema,
  resetSchema,
  tokenSchema,
  webhookSchema,
  createProjectSchema,
  createTicketSchema,
  listQuerySchema,
  loginSchema,
  registerSchema,
  transitionSchema,
  updateTicketSchema,
  type AuthResponse,
  type User,
} from "@ticketing/shared";
import { me, requireAdmin, requireAuth, signToken, verifyBearer } from "./auth";
import { bus, type ChangeEvent } from "./hooks";
import { clientIp, rateLimit } from "./ratelimit";
import * as extras from "./extras";
import { exec, pool, rows } from "./db";
import { ah, HttpError } from "./http";
import * as svc from "./service";

export const router = Router();

/* ---------- Auth ---------- */
router.post(
  "/auth/register",
  ah(async (req, res) => {
    const input = registerSchema.parse(req.body);
    const [{ n }] = await rows<{ n: number }>(pool, "SELECT COUNT(*) AS n FROM users");
    const role = n === 0 ? "ADMIN" : "MEMBER"; // the first account becomes admin
    const hash = await bcrypt.hash(input.password, 10);
    let id: number;
    try {
      id = (await exec(pool, "INSERT INTO users (email, name, password_hash, role) VALUES (?,?,?,?)", [
        input.email, input.name, hash, role,
      ])).insertId;
    } catch (e: any) {
      if (e?.code === "ER_DUP_ENTRY") throw new HttpError(409, "An account with this email already exists");
      throw e;
    }
    const user: User = { id, email: input.email, name: input.name, role };
    const body: AuthResponse = { token: signToken({ id, role }), user };
    res.status(201).json(body);
  }),
);

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 10,
  key: (req) => `${clientIp(req)}:${String(req.body?.email ?? "").toLowerCase()}`,
  message: "Too many sign-in attempts. Wait a few minutes and try again.",
});
const resetLimiter = rateLimit({ windowMs: 60 * 60_000, max: 5, key: clientIp });

router.post(
  "/auth/login",
  loginLimiter,
  ah(async (req, res) => {
    const input = loginSchema.parse(req.body);
    const [row] = await rows<User & { password_hash: string }>(
      pool,
      "SELECT id, email, name, role, password_hash FROM users WHERE email = ?",
      [input.email],
    );
    // Same message for unknown email and wrong password.
    if (!row || !(await bcrypt.compare(input.password, row.password_hash))) {
      throw new HttpError(401, "Email or password is incorrect");
    }
    const user: User = { id: row.id, email: row.email, name: row.name, role: row.role };
    const body: AuthResponse = { token: signToken({ id: user.id, role: user.role }), user };
    res.json(body);
  }),
);

router.post(
  "/auth/forgot",
  resetLimiter,
  ah(async (req, res) => {
    const { email } = forgotSchema.parse(req.body);
    await extras.requestPasswordReset(email);
    res.status(202).json({ ok: true }); // same answer whether or not the account exists
  }),
);

router.post(
  "/auth/reset",
  resetLimiter,
  ah(async (req, res) => {
    const { token, password } = resetSchema.parse(req.body);
    await extras.resetPassword(token, password);
    res.json({ ok: true });
  }),
);

// GitHub calls this with a signed payload; no user session.
router.post(
  "/integrations/github",
  ah(async (req, res) => {
    const raw = (req as any).rawBody as Buffer | undefined;
    if (!extras.verifyGithubSignature(raw, req.get("x-hub-signature-256"))) throw new HttpError(401, "Bad signature");
    res.json(await extras.handleGithubEvent(String(req.get("x-github-event")), req.body));
  }),
);

// Live updates over Server-Sent Events. EventSource cannot set headers, so the token rides in the query.
router.get(
  "/events",
  ah(async (req, res) => {
    await verifyBearer(String(req.query.token ?? ""));
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
    res.flushHeaders();
    res.write("retry: 3000\n\n");
    const onChange = (e: ChangeEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    bus.on("change", onChange);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      bus.off("change", onChange);
    });
  }),
);

/* ---------- Everything below needs a signed-in user ---------- */
router.use(requireAuth);

router.patch(
  "/auth/me",
  ah(async (req, res) => {
    const { name } = profileSchema.parse(req.body);
    await extras.updateProfile(me(req).id, name);
    const [u] = await rows<User>(pool, "SELECT id, email, name, role FROM users WHERE id = ?", [me(req).id]);
    res.json(u);
  }),
);

router.post(
  "/auth/password",
  ah(async (req, res) => {
    const input = passwordSchema.parse(req.body);
    await extras.changePassword(me(req).id, input.currentPassword, input.newPassword);
    res.json({ ok: true });
  }),
);

router.get("/tokens", ah(async (req, res) => void res.json(await extras.listTokens(me(req).id))));
router.post(
  "/tokens",
  ah(async (req, res) => {
    const { name } = tokenSchema.parse(req.body);
    res.status(201).json(await extras.createToken(me(req).id, name));
  }),
);
router.delete(
  "/tokens/:id",
  ah(async (req, res) => {
    await extras.revokeToken(me(req).id, Number(req.params.id));
    res.status(204).end();
  }),
);

router.get("/notifications", ah(async (req, res) => void res.json(await extras.listNotifications(me(req).id))));
router.post(
  "/notifications/read",
  ah(async (req, res) => {
    const id = req.body?.id ? Number(req.body.id) : undefined;
    await extras.markNotificationsRead(me(req).id, id);
    res.json({ ok: true });
  }),
);

router.get("/webhooks", requireAdmin, ah(async (_req, res) => void res.json(await extras.listWebhooks())));
router.post(
  "/webhooks",
  requireAdmin,
  ah(async (req, res) => {
    const w = webhookSchema.parse(req.body);
    res.status(201).json(await extras.createWebhook(w.url, w.secret, w.projectId ?? null));
  }),
);
router.delete(
  "/webhooks/:id",
  requireAdmin,
  ah(async (req, res) => {
    await extras.deleteWebhook(Number(req.params.id));
    res.status(204).end();
  }),
);

router.get(
  "/auth/me",
  ah(async (req, res) => {
    const [u] = await rows<User>(pool, "SELECT id, email, name, role FROM users WHERE id = ?", [me(req).id]);
    if (!u) throw new HttpError(401, "Account no longer exists");
    res.json(u);
  }),
);

router.get("/users", ah(async (_req, res) => void res.json(await svc.listUsers())));

/* ---------- Projects ---------- */
router.get("/projects", ah(async (_req, res) => void res.json(await svc.listProjects())));
router.post(
  "/projects",
  requireAdmin,
  ah(async (req, res) => {
    const input = createProjectSchema.parse(req.body);
    res.status(201).json(await svc.createProject(input.key, input.name));
  }),
);

router.get("/projects/:id/activity", ah(async (req, res) => void res.json(await extras.activity(Number(req.params.id)))));
router.get("/projects/:id/workload", ah(async (req, res) => void res.json(await extras.workload(Number(req.params.id)))));
router.get(
  "/projects/:id/export.csv",
  ah(async (req, res) => {
    const csv = await extras.exportCsv(Number(req.params.id), me(req));
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="tickets.csv"' });
    res.send(csv);
  }),
);

/* ---------- Tickets ---------- */
router.post(
  "/tickets/import",
  ah(async (req, res) => {
    res.status(201).json(await extras.importTickets(importSchema.parse(req.body), me(req)));
  }),
);
router.post(
  "/tickets/bulk",
  ah(async (req, res) => {
    res.json(await extras.bulk(bulkSchema.parse(req.body), me(req)));
  }),
);

router.get(
  "/tickets",
  ah(async (req, res) => {
    res.json(await svc.listTickets(listQuerySchema.parse(req.query), me(req)));
  }),
);

router.post(
  "/tickets",
  ah(async (req, res) => {
    const input = createTicketSchema.parse(req.body);
    res.status(201).json(await svc.createTicket(input, me(req).id));
  }),
);

router.get("/tickets/:key", ah(async (req, res) => void res.json(await svc.getTicketDetail(req.params.key!))));

router.patch(
  "/tickets/:key",
  ah(async (req, res) => {
    const input = updateTicketSchema.parse(req.body);
    res.json(await svc.updateTicket(req.params.key!, input, me(req)));
  }),
);

router.post(
  "/tickets/:key/transition",
  ah(async (req, res) => {
    const { status } = transitionSchema.parse(req.body);
    res.json(await svc.transitionTicket(req.params.key!, status, me(req)));
  }),
);

router.post(
  "/tickets/:key/comments",
  ah(async (req, res) => {
    const { body } = commentSchema.parse(req.body);
    res.status(201).json(await svc.addComment(req.params.key!, body, me(req)));
  }),
);

router.patch(
  "/tickets/:key/comments/:id",
  ah(async (req, res) => {
    const { body } = commentSchema.parse(req.body);
    await svc.editComment(req.params.key!, Number(req.params.id), body, me(req));
    res.json({ ok: true });
  }),
);

router.delete(
  "/tickets/:key/comments/:id",
  ah(async (req, res) => {
    await svc.deleteComment(req.params.key!, Number(req.params.id), me(req));
    res.status(204).end();
  }),
);

router.post("/tickets/:key/restore", ah(async (req, res) => void res.json(await svc.restoreTicket(req.params.key!, me(req)))));

router.post(
  "/tickets/:key/links",
  ah(async (req, res) => {
    const { kind, target } = linkSchema.parse(req.body);
    res.status(201).json(await svc.addLink(req.params.key!, kind, target, me(req)));
  }),
);

router.delete(
  "/tickets/:key/links/:id",
  ah(async (req, res) => void res.json(await svc.removeLink(req.params.key!, Number(req.params.id), me(req)))),
);

router.delete(
  "/tickets/:key",
  ah(async (req, res) => {
    await svc.deleteTicket(req.params.key!, me(req));
    res.status(204).end();
  }),
);
