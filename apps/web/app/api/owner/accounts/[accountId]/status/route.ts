import { and, eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { ownerAccountStatusSchema } from "@pisolite/shared";
import { db } from "@/db";
import { customerAccounts, sessions } from "@/db/schema";
import { assertAccountOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";
import { endSession, settleExpiredSessions } from "@/lib/session-engine";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ accountId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { accountId } = await context.params;
    await assertAccountOwnership(shopId, accountId);

    const body = ownerAccountStatusSchema.parse(await request.json());
    const now = new Date();

    const { updated, kickedPcId } = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { accountId, now }, tx);

      let kickedPc: string | null = null;
      if (body.status === "banned") {
        const [liveSession] = await tx
          .select()
          .from(sessions)
          .where(
            and(
              eq(sessions.customerAccountId, accountId),
              inArray(sessions.status, ["active", "paused"]),
            ),
          )
          .limit(1);

        if (liveSession?.currentPcId) {
          kickedPc = liveSession.currentPcId;
          await endSession({
            shopId,
            pcId: liveSession.currentPcId,
            reasonStatus: "kicked",
            now,
            executor: tx,
          });
        }
      }

      const [acct] = await tx
        .update(customerAccounts)
        .set({
          status: body.status,
          banReason:
            body.status === "banned" ? (body.ban_reason ?? null) : null,
          updatedAt: now,
        })
        .where(eq(customerAccounts.id, accountId))
        .returning();

      return { updated: acct!, kickedPcId: kickedPc };
    });

    if (kickedPcId) {
      await emitSignal(kickedPcId, "session");
      publishOwnerSignal(shopId, { event: "pc_updated", pc_id: kickedPcId });
    }
    publishOwnerSignal(shopId, {
      event: "account_updated",
      account_id: accountId,
    });

    return jsonOk({
      account: {
        id: updated.id,
        username: updated.username,
        balance_seconds: updated.balanceSeconds,
        status: updated.status,
        ban_reason: updated.banReason,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
