import bcrypt from "bcryptjs";
import { exec, pool, rows } from "./db";
import { migrate } from "./migrate";
import { addComment, createProject, createTicket, transitionTicket } from "./service";

async function ensureUser(email: string, name: string, role: "ADMIN" | "MEMBER") {
  const [existing] = await rows<{ id: number }>(pool, "SELECT id FROM users WHERE email = ?", [email]);
  if (existing) return existing.id;
  const hash = await bcrypt.hash("password123", 10);
  return (await exec(pool, "INSERT INTO users (email, name, password_hash, role) VALUES (?,?,?,?)", [email, name, hash, role])).insertId;
}

async function main() {
  await migrate();
  const adminId = await ensureUser("admin@example.com", "Ada Admin", "ADMIN");
  const samId = await ensureUser("sam@example.com", "Sam Rivera", "MEMBER");
  const mayaId = await ensureUser("maya@example.com", "Maya Chen", "MEMBER");

  let [proj] = await rows<{ id: number }>(pool, "SELECT id FROM projects WHERE key_prefix = 'WEB'");
  if (!proj) {
    const p = await createProject("WEB", "Website");
    proj = { id: p.id };
  }
  const [{ n }] = await rows<{ n: number }>(pool, "SELECT COUNT(*) AS n FROM tickets WHERE project_id = ?", [proj.id]);
  if (n > 0) {
    console.log("Demo data already present.");
    return pool.end();
  }

  const mk = (title: string, o: Partial<Parameters<typeof createTicket>[0]> = {}, reporter = adminId) =>
    createTicket({ projectId: proj!.id, title, description: "", type: "TASK", priority: "MEDIUM", labels: [], ...o }, reporter);

  const t1 = await mk("Login button fails on Safari", {
    type: "BUG", priority: "HIGH", assigneeId: samId, labels: ["auth", "frontend"],
    description: "Steps to reproduce:\n1. Open /login in Safari 17\n2. Enter valid credentials\n3. Click Sign in\n\nExpected: redirected to dashboard. Actual: nothing happens.",
  });
  await transitionTicket(t1.key, "IN_PROGRESS", { id: samId, role: "MEMBER" });
  await addComment(t1.key, "Reproduced on Safari 17.2. Looks like a cookie SameSite issue.", { id: samId, role: "MEMBER" });

  const t2 = await mk("Add dark mode toggle", { type: "FEATURE", priority: "LOW", assigneeId: mayaId, labels: ["frontend", "design"] });
  await transitionTicket(t2.key, "IN_PROGRESS", { id: mayaId, role: "MEMBER" });
  await transitionTicket(t2.key, "IN_REVIEW", { id: mayaId, role: "MEMBER" });

  const t3 = await mk("Checkout page crashes with empty cart", { type: "BUG", priority: "CRITICAL", labels: ["checkout"] });
  await addComment(t3.key, "Seeing ~40 errors/hour in production logs.", { id: adminId, role: "ADMIN" });

  const t4 = await mk("Upgrade to Node 22", { priority: "MEDIUM", assigneeId: samId, labels: ["infra"] });
  await transitionTicket(t4.key, "IN_PROGRESS", { id: samId, role: "MEMBER" });
  await transitionTicket(t4.key, "IN_REVIEW", { id: samId, role: "MEMBER" });
  await transitionTicket(t4.key, "DONE", { id: adminId, role: "ADMIN" });

  await mk("Write onboarding docs", { priority: "LOW", labels: ["docs"] });
  await mk("Export tickets to CSV", { type: "FEATURE", priority: "MEDIUM", labels: ["reports"] }, mayaId);
  await mk("Rate-limit the login endpoint", { type: "TASK", priority: "HIGH", labels: ["security", "auth"] });

  console.log("Seeded demo data. Sign in with admin@example.com / password123");
  await pool.end();
}

main().catch((e) => {
  console.error("Seed failed:", e.message);
  process.exit(1);
});
