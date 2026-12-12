import { NextRequest } from "next/server";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "@/db";
import { pcCommands } from "@/db/schema";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";
import { endSession, settleExpiredSessions } from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    const pc = await assertPcOwnership(shopId, pcId);

    if (pc.isMaintenance) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "PC is in maintenance mode; disable maintenance instead of kicking",
      );
    }

    const now = new Date();
    const { ended, queuedLockNow } = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { pcId, now }, tx);
      const endRes = await endSession({
        shopId,
        pcId,
        reasonStatus: "kicked",
        now,
        executor: tx,
      });

      const needsLockNow =
        pc.lastLocalState === "offline_unlocked" ||
        pc.lastLocalState === "maintenance";

      if (needsLockNow) {
        await tx.insert(pcCommands).values({
          pcId,
          action: "lock_now",
          status: "pending",
          createdAt: now,
        });
      }

      return { ended: endRes.ended, queuedLockNow: needsLockNow };
    });

    if (ended) await emitSignal(pcId, "session");
    if (queuedLockNow) await emitSignal(pcId, "command");
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    if (ended) {
      publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });
    }

    return jsonOk({ ok: true, ended, queued_lock_now: queuedLockNow });
  } catch (err) {
    return handleRouteError(err);
  }
}
