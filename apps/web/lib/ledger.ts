import { db, type AppDb } from "../db/index";
import { salesLedger, timeLogs } from "../db/schema";
import { isUniqueViolation } from "./db-errors";

type DbOrTx = Pick<AppDb, "insert">;

export interface RecordSaleInput {
  shopId: string;
  amountPesos: number;
  minutesGranted: number;
  source: "manual_cash" | "offline_code";
  targetType: "guest_session" | "account_topup";
  presetSnapshot?: Record<string, unknown> | null;
  sessionId?: string | null;
  pcId?: string | null;
  customerAccountId?: string | null;
  idempotencyKey?: string | null;
  createdAt?: Date;
}

/**
 * Records a paid sale in `sales_ledger`.
 * - Skips ₱0 / free / promo grants (`amountPesos <= 0`).
 * - Idempotently ignores duplicate `(shop_id, idempotency_key)` retries.
 */
export async function recordSale(
  input: RecordSaleInput,
  executor: DbOrTx = db,
): Promise<{ inserted: boolean; id: string | null }> {
  if (input.amountPesos <= 0) {
    return { inserted: false, id: null };
  }

  try {
    const [row] = await executor
      .insert(salesLedger)
      .values({
        shopId: input.shopId,
        amountPesos: input.amountPesos.toFixed(2),
        minutesGranted: input.minutesGranted,
        presetSnapshot: input.presetSnapshot ?? null,
        source: input.source,
        targetType: input.targetType,
        sessionId: input.sessionId ?? null,
        pcId: input.pcId ?? null,
        customerAccountId: input.customerAccountId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .returning();

    return { inserted: true, id: row?.id ?? null };
  } catch (err) {
    if (
      input.idempotencyKey &&
      isUniqueViolation(err, "sales_ledger_shop_idempotency_uniq")
    ) {
      return { inserted: false, id: null };
    }
    throw err;
  }
}

export interface RecordUsageInput {
  shopId: string;
  pcId: string;
  sessionId?: string | null;
  customerAccountId?: string | null;
  sessionType: "guest" | "member" | "maintenance";
  startedAt: Date;
  endedAt: Date;
}

export async function recordUsage(
  input: RecordUsageInput,
  executor: DbOrTx = db,
): Promise<void> {
  const secondsConsumed = Math.max(
    0,
    Math.floor((input.endedAt.getTime() - input.startedAt.getTime()) / 1000),
  );

  await executor.insert(timeLogs).values({
    shopId: input.shopId,
    pcId: input.pcId,
    sessionId: input.sessionId ?? null,
    customerAccountId: input.customerAccountId ?? null,
    sessionType: input.sessionType,
    secondsConsumed,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
  });
}
