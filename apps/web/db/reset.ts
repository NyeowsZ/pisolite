import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const PGLITE_DATA_DIR = path.resolve(WEB_ROOT, "pgdata");

async function main() {
  if (process.env.USE_PGLITE !== "true" && process.env.DATABASE_URL) {
    console.error(
      "[reset] Refusing to wipe remote DATABASE_URL. Set USE_PGLITE=true to reset local PGlite.",
    );
    process.exit(1);
  }

  process.env.USE_PGLITE = "true";

  if (fs.existsSync(PGLITE_DATA_DIR)) {
    fs.rmSync(PGLITE_DATA_DIR, { recursive: true, force: true });
    console.log(`[reset] Removed ${PGLITE_DATA_DIR}`);
  }

  const { runMigrations } = await import("./migrate");
  const { runSeed } = await import("./seed");

  await runMigrations();
  await runSeed();
  console.log("[reset] Local PGlite database reset complete.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[reset] Failed:", err);
  process.exit(1);
});
