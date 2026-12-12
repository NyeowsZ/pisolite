import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { customerAccounts, pcs, sessions } from "@/db/schema";
import { handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import {
  computeLiveRemainingSeconds,
  settleExpiredSessions,
} from "@/lib/session-engine";

export async function GET(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    const now = new Date();
    await settleExpiredSessions(shopId, { pcId, now });

    const [pc] = await db.select().from(pcs).where(eq(pcs.id, pcId)).limit(1);
    if (!pc) {
      return jsonOk({ is_maintenance: false, session: null });
    }

    if (!pc.activeSessionId) {
      return jsonOk({ is_maintenance: pc.isMaintenance, session: null });
    }

    const [row] = await db
      .select({
        session: sessions,
        memberUsername: customerAccounts.username,
      })
      .from(sessions)
      .leftJoin(
        customerAccounts,
        eq(sessions.customerAccountId, customerAccounts.id),
      )
      .where(eq(sessions.id, pc.activeSessionId))
      .limit(1);

    if (
      !row ||
      (row.session.status !== "active" && row.session.status !== "paused")
    ) {
      return jsonOk({ is_maintenance: pc.isMaintenance, session: null });
    }

    return jsonOk({
      is_maintenance: pc.isMaintenance,
      session: {
        id: row.session.id,
        type: row.session.type,
        status: row.session.status,
        remaining_seconds: computeLiveRemainingSeconds(row.session, now),
        ...(row.memberUsername ? { member_username: row.memberUsername } : {}),
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
