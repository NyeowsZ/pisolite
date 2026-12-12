import { and, desc, eq, gte, lte } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { salesLedger } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";

function getManilaDayBounds(now = new Date()): { from: Date; to: Date } {
  // Asia/Manila is fixed UTC+8
  const manilaMs = now.getTime() + 8 * 60 * 60 * 1000;
  const manilaDate = new Date(manilaMs);
  const startUtcMs =
    Date.UTC(
      manilaDate.getUTCFullYear(),
      manilaDate.getUTCMonth(),
      manilaDate.getUTCDate(),
      0,
      0,
      0,
      0,
    ) -
    8 * 60 * 60 * 1000;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000 - 1;
  return { from: new Date(startUtcMs), to: new Date(endUtcMs) };
}

export async function GET(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const url = request.nextUrl;
    const defaults = getManilaDayBounds();

    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const from = fromParam ? new Date(fromParam) : defaults.from;
    const to = toParam ? new Date(toParam) : defaults.to;

    const rows = await db
      .select()
      .from(salesLedger)
      .where(
        and(
          eq(salesLedger.shopId, shopId),
          gte(salesLedger.createdAt, from),
          lte(salesLedger.createdAt, to),
        ),
      )
      .orderBy(desc(salesLedger.createdAt));

    const totalPesos = rows.reduce((sum, r) => sum + Number(r.amountPesos), 0);

    return jsonOk({
      total_pesos: Number(totalPesos.toFixed(2)),
      count: rows.length,
      entries: rows.map((r) => ({
        id: r.id,
        pc_id: r.pcId,
        customer_account_id: r.customerAccountId,
        source: r.source,
        target_type: r.targetType,
        amount_pesos: Number(r.amountPesos),
        minutes_granted: r.minutesGranted,
        preset_snapshot: r.presetSnapshot,
        created_at: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
