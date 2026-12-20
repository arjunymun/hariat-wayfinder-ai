import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, getDb } from "./pool.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

export async function runMigrations(): Promise<{ applied: string[]; dbMode: string }> {
  const db = await getDb();

  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existingRes = await db.query<{ version: string }>("SELECT version FROM schema_migrations");
  const appliedSet = new Set(existingRes.rows.map((r) => r.version));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const applied: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await db.exec(sql);
    await db.query("INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING", [file]);
    applied.push(file);
  }

  return { applied, dbMode: db.mode };
}

// Run when invoked directly via `npm run db:migrate`
const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (invokedDirectly) {
  runMigrations()
    .then((res) => {
      console.log(`[db:migrate] mode=${res.dbMode} applied=${res.applied.length ? res.applied.join(",") : "none (up to date)"}`);
      return closeDb();
    })
    .catch((err) => {
      console.error("[db:migrate] failed:", err);
      process.exit(1);
    });
}
