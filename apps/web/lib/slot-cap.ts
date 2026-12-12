import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db, type AppDb } from "../db/index";
import { pcs, shops } from "../db/schema";
import { AppError } from "./http";

export const ZOMBIE_TIMEOUT_SEC = 90;

type TxOrDb = Pick<AppDb, "select" | "update" | "execute">;

export function getActiveHeartbeatCutoff(now = new Date()): Date {
  return new Date(now.getTime() - ZOMBIE_TIMEOUT_SEC * 1000);
}

export async function countActivePcs(
  shopId: string,
  options?: { excludePcId?: string; now?: Date },
  executor: TxOrDb = db,
): Promise<number> {
  const cutoff = getActiveHeartbeatCutoff(options?.now);
  const conditions = [
    eq(pcs.shopId, shopId),
    isNull(pcs.unlinkedAt),
    gt(pcs.lastHeartbeatAt, cutoff),
  ];
  if (options?.excludePcId) {
    conditions.push(ne(pcs.id, options.excludePcId));
  }

  const [row] = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(pcs)
    .where(and(...conditions));

  return Number(row?.count ?? 0);
}

/**
 * Serializes concurrent active-slot admission using `SELECT ... FROM shops WHERE id = $1 FOR UPDATE`,
 * checks `active_count < max_active_pcs`, and atomically stamps `pcs.last_heartbeat_at = now`.
 */
export async function enforceSlotCap(
  shopId: string,
  pcId: string,
  now = new Date(),
  executor?: TxOrDb,
): Promise<{ activeCount: number; maxActivePcs: number }> {
  const run = async (tx: TxOrDb) => {
    const locked = await tx.execute(
      sql`SELECT id, max_active_pcs FROM shops WHERE id = ${shopId} FOR UPDATE`,
    );
    const rows = Array.isArray(locked)
      ? locked
      : ((locked as { rows?: Array<Record<string, unknown>> }).rows ?? []);
    const shopRow = rows[0] as { max_active_pcs?: number } | undefined;

    if (!shopRow) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Shop not found");
    }

    const maxActivePcs = Number(shopRow.max_active_pcs ?? 1);
    const otherActiveCount = await countActivePcs(
      shopId,
      { excludePcId: pcId, now },
      tx,
    );

    if (otherActiveCount >= maxActivePcs) {
      throw new AppError(
        API_ERROR_CODES.SLOT_CAP_REACHED,
        `Active PC limit reached (${otherActiveCount}/${maxActivePcs})`,
        {
          active_count: otherActiveCount,
          max_active_pcs: maxActivePcs,
        },
      );
    }

    await tx
      .update(pcs)
      .set({ lastHeartbeatAt: now })
      .where(eq(pcs.id, pcId));

    return {
      activeCount: otherActiveCount + 1,
      maxActivePcs,
    };
  };

  if (executor) {
    return run(executor);
  }
  return db.transaction(async (tx) => run(tx));
}
