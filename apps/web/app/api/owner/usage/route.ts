import { and, desc, eq, gte, lte } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { timeLogs } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { settleExpiredSessions } from "@/lib/session-engine";

function getManilaDayBounds(now = new Date()): { from: Date; to: Date } {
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
    await settleExpiredSessions(shopId);

    const url = request.nextUrl;
    const defaults = getManilaDayBounds();
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const pcIdParam = url.searchParams.get("pc_id");

    const from = fromParam ? new Date(fromParam) : defaults.from;
    const to = toParam ? new Date(toParam) : defaults.to;

    const conditions = [
      eq(timeLogs.shopId, shopId),
      gte(timeLogs.startedAt, from),
      lte(timeLogs.startedAt, to),
    ];
    if (pcIdParam) {
      conditions.push(eq(timeLogs.pcId, pcIdParam));
    }

    const rows = await db
      .select()
      .from(timeLogs)
      .where(and(...conditions))
      .orderBy(desc(timeLogs.startedAt));

    const totalSeconds = rows.reduce((sum, r) => sum + r.secondsConsumed, 0);

    return jsonOk({
      total_seconds: totalSeconds,
      entries: rows.map((r) => ({
        id: r.id,
        pc_id: r.pcId,
        session_id: r.sessionId,
        customer_account_id: r.customerAccountId,
        session_type: r.sessionType,
        started_at: r.startedAt.toISOString(),
        ended_at: r.endedAt.toISOString(),
        seconds_consumed: r.secondsConsumed,
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
