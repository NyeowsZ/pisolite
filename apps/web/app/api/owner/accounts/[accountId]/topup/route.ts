import { and, eq, inArray, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { ownerTopupAccountSchema } from "@pisolite/shared";
import { db } from "@/db";
import { customerAccounts, sessions } from "@/db/schema";
import { assertAccountOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { recordSale } from "@/lib/ledger";
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";
import {
  computeLiveRemainingSeconds,
  settleExpiredSessions,
} from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ accountId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { accountId } = await context.params;
    await assertAccountOwnership(shopId, accountId);

    const body = ownerTopupAccountSchema.parse(await request.json());
    const addedSeconds = body.minutes * 60;
    const now = new Date();

    const result = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { accountId, now }, tx);

      const sale = await recordSale(
        {
          shopId,
          amountPesos: body.amount_pesos,
          minutesGranted: body.minutes,
          source: "manual_cash",
          targetType: "account_topup",
          customerAccountId: accountId,
          presetSnapshot: body.preset_snapshot ?? null,
          idempotencyKey: body.idempotency_key ?? null,
          createdAt: now,
        },
        tx,
      );

      if (body.amount_pesos > 0 && body.idempotency_key && !sale.inserted) {
        const [acct] = await tx
          .select()
          .from(customerAccounts)
          .where(eq(customerAccounts.id, accountId))
          .limit(1);
        return {
          balance_seconds: acct!.balanceSeconds,
          activePcId: null as string | null,
          applied: false,
        };
      }

      const [updatedAcct] = await tx
        .update(customerAccounts)
        .set({
          balanceSeconds: sql`${customerAccounts.balanceSeconds} + ${addedSeconds}`,
          updatedAt: now,
        })
        .where(eq(customerAccounts.id, accountId))
        .returning();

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

      if (liveSession) {
        if (liveSession.status === "paused") {
          const nextRemaining = liveSession.remainingSeconds + addedSeconds;
          await tx
            .update(sessions)
            .set({ remainingSeconds: nextRemaining })
            .where(eq(sessions.id, liveSession.id));
          return {
            balance_seconds: nextRemaining,
            activePcId: liveSession.currentPcId,
            applied: true,
          };
        }

        const nextRemaining =
          computeLiveRemainingSeconds(liveSession, now) + addedSeconds;
        await tx
          .update(sessions)
          .set({
            remainingSeconds: nextRemaining,
            endsAt: new Date(now.getTime() + nextRemaining * 1000),
          })
          .where(eq(sessions.id, liveSession.id));

        return {
          balance_seconds: nextRemaining,
          activePcId: liveSession.currentPcId,
          applied: true,
        };
      }

      return {
        balance_seconds: updatedAcct!.balanceSeconds,
        activePcId: null as string | null,
        applied: true,
      };
    });

    if (result.activePcId) {
      await emitSignal(result.activePcId, "session");
    }
    publishOwnerSignal(shopId, {
      event: "account_updated",
      account_id: accountId,
    });
    if (body.amount_pesos > 0 && result.applied) {
      publishOwnerSignal(shopId, { event: "sales_updated" });
    }

    return jsonOk({ balance_seconds: result.balance_seconds });
  } catch (err) {
    return handleRouteError(err);
  }
}
