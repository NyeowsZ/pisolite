import { defineConfig } from "drizzle-kit";

if (process.env.USE_PGLITE !== "true") {
  try {
    process.loadEnvFile?.();
  } catch {
    // .env is optional for local PGlite mode
  }
}

export default defineConfig({
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  schemaFilter: ["public"],
  ...(process.env.DATABASE_URL && process.env.USE_PGLITE !== "true"
    ? { dbCredentials: { url: process.env.DATABASE_URL } }
    : {}),
});
