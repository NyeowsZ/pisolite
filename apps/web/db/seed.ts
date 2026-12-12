import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RatePreset } from "@pisolite/shared";
import { db, dbDriver } from "./index";
import { DEFAULT_SHOP_SETTINGS, shops } from "./schema";

export const DEFAULT_MVP_RATE_PRESETS: RatePreset[] = [
  { id: "preset-15m", version: 1, label: "₱5 / 15m", minutes: 15, amount_pesos: 5 },
  { id: "preset-30m", version: 1, label: "₱10 / 30m", minutes: 30, amount_pesos: 10 },
  { id: "preset-60m", version: 1, label: "₱20 / 1hr", minutes: 60, amount_pesos: 20 },
  { id: "preset-180m", version: 1, label: "₱50 / 3hr", minutes: 180, amount_pesos: 50 },
];

export async function runSeed() {
  const existing = await db.select().from(shops).limit(1);
  if (existing.length > 0) {
    console.log(`[seed:${dbDriver}] Shop already exists (${existing[0]!.id}), skipping.`);
    return existing[0]!;
  }

  const [created] = await db
    .insert(shops)
    .values({
      name: "PisoLite Demo Shop",
      planTier: "free",
      maxActivePcs: 3,
      ratePresets: DEFAULT_MVP_RATE_PRESETS,
      settings: DEFAULT_SHOP_SETTINGS,
    })
    .returning();

  console.log(`[seed:${dbDriver}] Created default shop: ${created!.name} (${created!.id})`);
  return created!;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[seed] Failed:", err);
      process.exit(1);
    });
}
