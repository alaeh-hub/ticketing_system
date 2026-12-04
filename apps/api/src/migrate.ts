import { pathToFileURL } from "node:url";
import { pool, rows, exec } from "./db";
import { COLUMNS, SCHEMA } from "./schema";

export async function migrate() {
  for (const sql of SCHEMA) await exec(pool, sql);
  for (const [table, column, ddl] of COLUMNS) {
    const [has] = await rows(
      pool,
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
      [table, column],
    );
    if (!has) await exec(pool, `ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
  // Make sure there is always at least one project to file tickets in.
  const [{ n }] = await rows<{ n: number }>(pool, "SELECT COUNT(*) AS n FROM projects");
  if (n === 0) {
    await exec(pool, "INSERT INTO projects (key_prefix, name) VALUES ('TKT', 'Ticketing')");
  }
}

// Allow `npm run migrate`
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  migrate()
    .then(() => {
      console.log("Database schema is up to date.");
      return pool.end();
    })
    .catch((e) => {
      console.error("Migration failed:", e.message);
      process.exit(1);
    });
}
