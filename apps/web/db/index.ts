import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(__dirname, "..");
export const PGLITE_DATA_DIR = path.resolve(WEB_ROOT, "pgdata");

if (process.env.USE_PGLITE !== "true") {
  try {
    process.loadEnvFile?.(path.resolve(WEB_ROOT, ".env"));
  } catch {
    // .env is optional when running locally with PGlite
  }
}

export type AppDb =
  | PgliteDatabase<typeof schema>
  | PostgresJsDatabase<typeof schema>;

interface DrizzleGlobalState {
  db: AppDb;
  pglite: PGlite | null;
  driver: "pglite" | "postgres";
}

declare global {
  // eslint-disable-next-line no-var
  var __drizzleDb: DrizzleGlobalState | undefined;
}

function createDbState(): DrizzleGlobalState {
  const useRemote =
    process.env.USE_PGLITE !== "true" && Boolean(process.env.DATABASE_URL);

  if (useRemote) {
    const req = createRequire(import.meta.url);
    // Lazy-load postgres.js only in remote mode so PGlite-only scripts stay fast
    const postgres = req("postgres") as typeof import("postgres");
    const { drizzle: drizzlePostgres } = req(
      "drizzle-orm/postgres-js",
    ) as typeof import("drizzle-orm/postgres-js");

    const client = postgres(process.env.DATABASE_URL!, {
      prepare: false,
      max: 5,
      ssl: "require",
      connect_timeout: 10,
      idle_timeout: 20,
      ...({ max_pipeline: 1, queue_timeout: 10, query_timeout: 15 } as Record<
        string,
        unknown
      >),
    });

    return {
      db: drizzlePostgres(client, { schema }),
      pglite: null,
      driver: "postgres",
    };
  }

  const pglite = new PGlite(PGLITE_DATA_DIR);
  return {
    db: drizzlePglite(pglite, { schema }),
    pglite,
    driver: "pglite",
  };
}

const state = (globalThis.__drizzleDb ??= createDbState());

export const db: AppDb = state.db;
export const pglite: PGlite | null = state.pglite;
export const dbDriver = state.driver;
