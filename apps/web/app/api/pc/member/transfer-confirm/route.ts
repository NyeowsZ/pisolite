import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import {
  API_ERROR_CODES,
  pcMemberTransferConfirmSchema,
} from "@pisolite/shared";
import { db } from "@/db";
import { pcs, sessions } from "@/db/schema";
import {
  assertAccountNotBanned,
  checkMemberConcurrency,
  verifyMember,
} from "@/lib/account-guard";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import {
  assertNotRateLimited,
  clearRateLimit,
  recordRateLimitFailure,
} from "@/lib/rate-limit";
import { emitMany, publishOwnerSignal } from "@/lib/realtime";
import { endSession, settleExpiredSessions } from "@/lib/session-engine";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    const body = pcMemberTransferConfirmSchema.parse(await request.json());
    const rlKey = `member_auth:${pcId}:${body.username.toLowerCase()}`;
    await assertNotRateLimited(rlKey);

    const account = await verifyMember(shopId, body.username, body.pin);
    if (!account) {
      await recordRateLimitFailure(rlKey);
      throw new AppError(
        API_ERROR_CODES.UNAUTHORIZED,
        "Invalid username or PIN",
      );
    }

    await clearRateLimit(rlKey);
    assertAccountNotBanned(account);

    const now = new Date();
    const { session, oldPcId } = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { now }, tx);

      const [freshPc] = await tx
        .select()
        .from(pcs)
        .where(eq(pcs.id, pcId))
        .limit(1);

      if (!freshPc || freshPc.isMaintenance || freshPc.activeSessionId) {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "PC is not available for member transfer",
        );
      }

      const conc = await checkMemberConcurrency(account.id, pcId, now, tx);
      let remainingSeconds = account.balanceSeconds;
      let previousPcId: string | null = null;

      if (conc.conflict) {
        if (conc.sourceOffline) {
          throw new AppError(
            API_ERROR_CODES.INVALID_STATE,
            "Cannot transfer from an offline PC",
          );
        }
        previousPcId = conc.activePcId;
        const endRes = await endSession({
          shopId,
          pcId: conc.activePcId,
          reasonStatus: "kicked",
          now,
          executor: tx,
        });
        if (endRes.balanceSeconds !== null) {
          remainingSeconds = endRes.balanceSeconds;
        }
      }

      if (remainingSeconds <= 0) {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "Account has zero remaining balance",
        );
      }

      const endsAt = new Date(now.getTime() + remainingSeconds * 1000);
      const [created] = await tx
        .insert(sessions)
        .values({
          shopId,
          type: "member",
          customerAccountId: account.id,
          currentPcId: pcId,
          status: "active",
          remainingSeconds,
          endsAt,
          startedAt: now,
          segmentStartedAt: now,
        })
        .returning();

      await tx
        .update(pcs)
        .set({ activeSessionId: created!.id })
        .where(eq(pcs.id, pcId));

      return {
        oldPcId: previousPcId,
        session: {
          id: created!.id,
          type: "member" as const,
          status: "active" as const,
          remaining_seconds: remainingSeconds,
          member_username: account.username,
        },
      };
    });

    await emitMany(oldPcId ? [oldPcId, pcId] : [pcId], "session");
    if (oldPcId) {
      publishOwnerSignal(shopId, { event: "pc_updated", pc_id: oldPcId });
    }
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    publishOwnerSignal(shopId, {
      event: "account_updated",
      account_id: account.id,
      pc_id: pcId,
    });

    return jsonOk({ session });
  } catch (err) {
    return handleRouteError(err);
  }
}
