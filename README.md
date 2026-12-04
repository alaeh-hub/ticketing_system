# Ticketing

A ticketing system for developer teams: projects, tickets with per-project keys (`WEB-12`),
a workflow state machine, a drag-and-drop Kanban board, comments, a full audit history,
filtering and search, and JWT authentication.

**Stack:** TypeScript everywhere. React 18 + Vite + TanStack Query (web), Node.js + Express +
Zod (API), MySQL via `mysql2`. One shared package holds the types, Zod schemas and workflow rules,
so the frontend and backend can never disagree about them.

```
ticketing-system/
├── apps/
│   ├── api/        Express API, SQL schema, seed script, tests
│   └── web/        React + Vite frontend
├── packages/
│   └── shared/     Types, Zod schemas, workflow transitions (used by both apps)
├── assets/branding/     Original BOSS logo files (web copies live in apps/web/public)
├── docker-compose.yml   MySQL 8.4 for local development
└── .env.example
```

## Quick start

Requirements: **Node.js 20+** and **MySQL 8** (or MariaDB 10.6+). Docker is the easiest way to get MySQL.

```bash
# 1. Install dependencies
npm install

# 2. Configure
cp .env.example .env            # Windows: copy .env.example .env

# 3. Start MySQL (skip if you already have a MySQL server and edited DATABASE_URL)
docker compose up -d

# 4. (Optional) load demo users and tickets
npm run db:seed

# 5. Run API (http://localhost:4000) and web app (http://localhost:5173)
npm run dev
```

Open **http://localhost:5173**.

- With demo data: sign in as `admin@example.com` / `password123` (also `sam@example.com`, `maya@example.com`).
- Without demo data: choose **Create account**. **The first account created becomes the admin.**

The API creates its tables automatically on startup (the schema is idempotent), so there is no
separate migration step. `npm run db:migrate` runs it on demand.

### Using your own MySQL instead of Docker

```sql
CREATE DATABASE ticketing CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'ticketing'@'%' IDENTIFIED BY 'ticketing';
GRANT ALL ON ticketing.* TO 'ticketing'@'%';
```
Then set `DATABASE_URL` in `.env`, e.g. `mysql://user:password@host:3306/ticketing`.

## Features

| Area | What you get |
|---|---|
| Tickets | Per-project keys (`WEB-1`, `WEB-2`…), type (bug/feature/task), priority, labels, assignee, description |
| Workflow | `Open → In progress → In review → Done`, with reopen. Invalid jumps (e.g. Open → Done) are rejected by the API and blocked on the board. Moving to *In progress* auto-assigns the ticket to you if it has no owner |
| Board | Drag cards between columns; columns that aren't valid targets dim while you drag |
| List view | Sortable-by-recency table with the same filters |
| Filters | Text search (title, description, key), assignee (anyone / me / unassigned / person), priority, type. Filters live in the URL, so views are shareable |
| History | Every change (status, assignee, priority, …) is written to an audit log shown on the ticket |
| Comments | Per-ticket discussion |
| Auth | Register / login, bcrypt password hashing, JWT (7 days), admin and member roles |
| Permissions | Any member can create and edit; only the reporter or an admin can delete; only admins create projects |
| Freshness | Boards and tickets refetch every 15 s and on window focus |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + web with hot reload |
| `npm run db:seed` | Create demo users, a `WEB` project and sample tickets |
| `npm run db:migrate` | Create/upgrade tables |
| `npm test` | API integration tests (needs MySQL running; they use the database from `.env`) |
| `npm run typecheck` | Type-check all packages |
| `npm run build` | Production build of the web app into `apps/web/dist` |
| `npm start` | Start the API; if `apps/web/dist` exists it also serves the web app on the same port |

## More features

| Feature | Where |
|---|---|
| Command palette | `Ctrl K`: jump to a ticket, create one, switch project, move or assign the open ticket |
| Keyboard shortcuts | `?` lists them: `c` new, `/` search, `j` and `k` move, `x` select, `v` view, `e` edit, `g t`, `g a`, `g w`, `g p` go to |
| Markdown | Descriptions and comments: code fences with highlighting, tables, `WEB-12` links, `@name` mentions |
| Notifications | Bell in the header: assigned to you, mentioned, status changes, comments. Email too when `SMTP_URL` is set |
| Relations | Blocks, parent of, duplicates. A ticket cannot move to Done while something blocking it is open |
| Due dates and sprints | Overdue markers, an overdue filter, a sprint filter with a done count |
| Saved views | Built-in chips plus your own, kept in this browser |
| Bulk actions and CSV | Select rows in the list view to move, assign, set priority or label; export and import CSV |
| Activity and workload | Project feed by day; open tickets per person |
| Undo delete | Deleting is soft. The toast offers Undo, and `POST /api/tickets/:key/restore` brings a ticket back |
| Live updates | Server-sent events (`/api/events`), so boards refresh when someone else changes a ticket |
| API tokens and webhooks | Profile page. Scripts send `Authorization: Bearer tkt_...`; admins add signed outgoing webhooks |
| GitHub | Point a GitHub webhook (push, pull request) at `/api/integrations/github` and set `GITHUB_WEBHOOK_SECRET`. Commits that mention `WEB-12` comment on the ticket, "fixes WEB-12" moves it to In review, a merged PR moves it to Done |
| Passwords | Forgot-password link (printed in the API console in development unless SMTP is set), change password, login rate limiting |

## Production

```bash
npm install
npm run build
NODE_ENV=production JWT_SECRET="$(openssl rand -hex 32)" DATABASE_URL=mysql://... npm start
# everything is now served from http://localhost:4000
```
`JWT_SECRET` is required when `NODE_ENV=production`.

## API reference

All routes are under `/api`. Everything except register/login needs `Authorization: Bearer <token>`.

| Method & path | Purpose |
|---|---|
| `POST /auth/register` `POST /auth/login` | Returns `{ token, user }` |
| `GET /auth/me` | Current user |
| `GET /users` | All users (for assignee pickers) |
| `GET /projects` `POST /projects` (admin) | List / create (`{ key, name }`) |
| `GET /tickets` | Query: `projectId status priority type assignee(me\|none\|id) q sort(updated\|created\|priority) page pageSize` |
| `POST /tickets` | `{ projectId, title, description?, type?, priority?, assigneeId?, labels? }` |
| `GET /tickets/:key` | Ticket + comments + history |
| `PATCH /tickets/:key` | Update title, description, type, priority, assigneeId, labels |
| `POST /tickets/:key/transition` | `{ status }`, validated against the workflow |
| `POST /tickets/:key/comments` | `{ body }` |
| `DELETE /tickets/:key` | Reporter or admin |

## Where to change things

- **Statuses / workflow rules:** `packages/shared/src/index.ts` (`STATUSES`, `TRANSITIONS`), and
  the transition logic in `apps/api/src/service.ts` (`transitionTicket`). Status is stored as plain
  text, so adding a status needs no database change.
- **Database tables:** `apps/api/src/schema.ts`.
- **Business logic:** `apps/api/src/service.ts`. **Routes:** `apps/api/src/routes.ts`.
- **Look and feel:** `apps/web/src/styles.css` (all colours are CSS variables at the top).

## Design notes and next steps

- **`mysql2` instead of an ORM.** Queries are plain parameterised SQL in one file
  (`service.ts`). If you prefer Prisma or Drizzle, only that file and `schema.ts` need replacing.
- **Updates are polled, not pushed.** For true real-time, add Socket.IO to the API and call
  `queryClient.invalidateQueries` from the web app when a message arrives.
- **Search is `LIKE`-based.** Fine for thousands of tickets. For more, add a `FULLTEXT` index
  or move to Meilisearch/Elasticsearch.
- **Not included yet:** file attachments, per-project roles and private projects, automation rules.
- The API runs through `tsx` (no separate compile step) to keep the monorepo simple; for a
  hardened deployment, compile with `tsc`/`tsup` and run the output with `node`.
