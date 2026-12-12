import { sql } from "drizzle-orm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, dbDriver, pglite } from "./index";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "migrations");

export async function runMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    console.log("[migrate] No .sql migration files found.");
    return;
  }

  const createTrackingSql = `
    CREATE TABLE IF NOT EXISTS _pisolite_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `;

  if (pglite) {
    await pglite.exec(createTrackingSql);
  } else {
    await db.execute(sql.raw(createTrackingSql));
  }

  for (const file of files) {
    const alreadyApplied = await db.execute(
      sql`SELECT 1 FROM _pisolite_migrations WHERE filename = ${file} LIMIT 1`,
    );
    const rows = Array.isArray(alreadyApplied)
      ? alreadyApplied
      : (alreadyApplied as { rows?: unknown[] }).rows ?? [];

    if (rows.length > 0) {
      continue;
    }

    const content = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    const statements = content
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    for (const stmt of statements) {
      if (pglite) {
        await pglite.exec(stmt);
      } else {
        await db.execute(sql.raw(stmt));
      }
    }

    await db.execute(
      sql`INSERT INTO _pisolite_migrations (filename) VALUES (${file}) ON CONFLICT DO NOTHING`,
    );
    console.log(`[migrate:${dbDriver}] Applied ${file}`);
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runMigrations()
    .then(() => {
      console.log(`[migrate:${dbDriver}] Complete.`);
      process.exit(0);
    })
    .catch((err) => {
      console.error("[migrate] Failed:", err);
      process.exit(1);
    });
}
