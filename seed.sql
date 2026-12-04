-- Ticketing demo data for MySQL Workbench (equivalent of `npm run db:seed`).
-- Prerequisite: the tables exist. Start the API once (`npm run dev`) so it creates them,
-- or run the CREATE TABLE statements from apps/api/src/schema.ts first.
-- Safe to re-run: it does nothing if the WEB project already has tickets.
-- Login for all three users: password123

USE ticketing;

START TRANSACTION;

-- Users (bcrypt hash of "password123")
INSERT IGNORE INTO users (email, name, password_hash, role) VALUES
  ('admin@example.com', 'Ada Admin',  '$2a$10$5uDjEF1c.PYUn0bJzUoApu.3RXu5uVFQVYOVdx1L2FWbKX.EB7XsK', 'ADMIN'),
  ('sam@example.com',   'Sam Rivera', '$2a$10$5uDjEF1c.PYUn0bJzUoApu.3RXu5uVFQVYOVdx1L2FWbKX.EB7XsK', 'MEMBER'),
  ('maya@example.com',  'Maya Chen',  '$2a$10$5uDjEF1c.PYUn0bJzUoApu.3RXu5uVFQVYOVdx1L2FWbKX.EB7XsK', 'MEMBER');

SET @admin := (SELECT id FROM users WHERE email = 'admin@example.com');
SET @sam   := (SELECT id FROM users WHERE email = 'sam@example.com');
SET @maya  := (SELECT id FROM users WHERE email = 'maya@example.com');

INSERT IGNORE INTO projects (key_prefix, name) VALUES ('WEB', 'Website');
SET @proj := (SELECT id FROM projects WHERE key_prefix = 'WEB');

-- Only seed tickets if the project is empty
SET @existing := (SELECT COUNT(*) FROM tickets WHERE project_id = @proj);

-- Tickets (number = per-project sequence, status already at final state)
INSERT INTO tickets (project_id, number, title, description, type, status, priority, labels, reporter_id, assignee_id)
SELECT @proj, v.number, v.title, v.description, v.type, v.status, v.priority, v.labels, v.reporter_id, v.assignee_id
FROM (
  SELECT 1 AS number, 'Login button fails on Safari' AS title,
         'Steps to reproduce:\n1. Open /login in Safari 17\n2. Enter valid credentials\n3. Click Sign in\n\nExpected: redirected to dashboard. Actual: nothing happens.' AS description,
         'BUG' AS type, 'IN_PROGRESS' AS status, 'HIGH' AS priority, 'auth,frontend' AS labels, @admin AS reporter_id, @sam AS assignee_id
  UNION ALL SELECT 2, 'Add dark mode toggle', '', 'FEATURE', 'IN_REVIEW', 'LOW', 'frontend,design', @admin, @maya
  UNION ALL SELECT 3, 'Checkout page crashes with empty cart', '', 'BUG', 'OPEN', 'CRITICAL', 'checkout', @admin, NULL
  UNION ALL SELECT 4, 'Upgrade to Node 22', '', 'TASK', 'DONE', 'MEDIUM', 'infra', @admin, @sam
  UNION ALL SELECT 5, 'Write onboarding docs', '', 'TASK', 'OPEN', 'LOW', 'docs', @admin, NULL
  UNION ALL SELECT 6, 'Export tickets to CSV', '', 'FEATURE', 'OPEN', 'MEDIUM', 'reports', @maya, NULL
  UNION ALL SELECT 7, 'Rate-limit the login endpoint', '', 'TASK', 'OPEN', 'HIGH', 'security,auth', @admin, NULL
) v
WHERE @existing = 0;

-- Keep the per-project counter in sync so new tickets continue at WEB-8
UPDATE projects SET ticket_seq = (SELECT COALESCE(MAX(number), 0) FROM tickets WHERE tickets.project_id = projects.id)
WHERE id = @proj;

-- Comments
INSERT INTO comments (ticket_id, author_id, body)
SELECT t.id, @sam, 'Reproduced on Safari 17.2. Looks like a cookie SameSite issue.'
FROM tickets t WHERE t.project_id = @proj AND t.number = 1 AND @existing = 0;

INSERT INTO comments (ticket_id, author_id, body)
SELECT t.id, @admin, 'Seeing ~40 errors/hour in production logs.'
FROM tickets t WHERE t.project_id = @proj AND t.number = 3 AND @existing = 0;

-- History (audit log)
INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, t.reporter_id, 'created', NULL, NULL
FROM tickets t WHERE t.project_id = @proj AND @existing = 0;

INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, @sam, 'status', 'OPEN', 'IN_PROGRESS' FROM tickets t WHERE t.project_id = @proj AND t.number IN (1, 4) AND @existing = 0;
INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, @maya, 'status', 'OPEN', 'IN_PROGRESS' FROM tickets t WHERE t.project_id = @proj AND t.number = 2 AND @existing = 0;
INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, @maya, 'status', 'IN_PROGRESS', 'IN_REVIEW' FROM tickets t WHERE t.project_id = @proj AND t.number = 2 AND @existing = 0;
INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, @sam, 'status', 'IN_PROGRESS', 'IN_REVIEW' FROM tickets t WHERE t.project_id = @proj AND t.number = 4 AND @existing = 0;
INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value)
SELECT t.id, @admin, 'status', 'IN_REVIEW', 'DONE' FROM tickets t WHERE t.project_id = @proj AND t.number = 4 AND @existing = 0;

COMMIT;

-- Check:
SELECT CONCAT(p.key_prefix, '-', t.number) AS ticket_key, t.title, t.status, t.priority FROM tickets t JOIN projects p ON p.id = t.project_id ORDER BY t.number;
