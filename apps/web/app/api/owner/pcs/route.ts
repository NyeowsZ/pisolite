import { and, asc, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { PcStatus } from "@pisolite/shared";
import { db } from "@/db";
import { customerAccounts, pcs, sessions, shops } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import {
  computeLiveRemainingSeconds,
  settleExpiredSessions,
} from "@/lib/session-engine";
import { getActiveHeartbeatCutoff } from "@/lib/slot-cap";

export async function GET(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const now = new Date();
    await settleExpiredSessions(shopId, { now });

    const [shop] = await db
      .select({ maxActivePcs: shops.maxActivePcs })
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    const rows = await db
      .select({
        pc: pcs,
        session: sessions,
        memberUsername: customerAccounts.username,
      })
      .from(pcs)
      .leftJoin(sessions, eq(pcs.activeSessionId, sessions.id))
      .leftJoin(
        customerAccounts,
        eq(sessions.customerAccountId, customerAccounts.id),
      )
      .where(and(eq(pcs.shopId, shopId), isNull(pcs.unlinkedAt)))
      .orderBy(asc(pcs.label));

    const cutoff = getActiveHeartbeatCutoff(now);
    let activeSlotCount = 0;

    const formatted = rows.map(({ pc, session, memberUsername }) => {
      const isOnline =
        pc.lastHeartbeatAt !== null &&
        pc.lastHeartbeatAt.getTime() > cutoff.getTime();
      if (isOnline) activeSlotCount++;

      const liveSession =
        session && (session.status === "active" || session.status === "paused")
          ? {
              id: session.id,
              type: session.type as "guest" | "member",
              status: session.status as "active" | "paused",
              remaining_seconds: computeLiveRemainingSeconds(session, now),
              customer_account_id: session.customerAccountId,
              member_username: memberUsername ?? null,
            }
          : null;

      let status: PcStatus;
      if (!isOnline) {
        status = "offline";
      } else if (pc.isMaintenance || pc.lastLocalState === "maintenance") {
        status = "maintenance";
      } else if (pc.lastLocalState === "offline_unlocked") {
        status = "offline_unlocked";
      } else if (liveSession?.status === "active") {
        status = "in_use";
      } else if (liveSession?.status === "paused") {
        status = "paused";
      } else {
        status = "locked";
      }

      return {
        id: pc.id,
        label: pc.label,
        keypad_number: pc.keypadNumber,
        status,
        is_maintenance: pc.isMaintenance,
        last_heartbeat_at: pc.lastHeartbeatAt?.toISOString() ?? null,
        active_session: liveSession,
      };
    });

    return jsonOk({
      active_slot_count: activeSlotCount,
      max_active_pcs: shop?.maxActivePcs ?? 1,
      pcs: formatted,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
