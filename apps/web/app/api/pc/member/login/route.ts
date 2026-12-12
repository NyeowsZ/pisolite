import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, pcMemberLoginSchema } from "@pisolite/shared";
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
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";
import { settleExpiredSessions } from "@/lib/session-engine";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    const body = pcMemberLoginSchema.parse(await request.json());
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
    const session = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { now }, tx);

      const [freshPc] = await tx
        .select()
        .from(pcs)
        .where(eq(pcs.id, pcId))
        .limit(1);

      if (!freshPc || freshPc.isMaintenance || freshPc.activeSessionId) {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "PC is not available for member login",
        );
      }

      if (account.balanceSeconds <= 0) {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "Account has zero remaining balance",
          { reason: "ZERO_BALANCE", balance_seconds: 0 },
        );
      }

      const conc = await checkMemberConcurrency(account.id, pcId, now, tx);
      if (conc.conflict) {
        throw new AppError(
          API_ERROR_CODES.MEMBER_ACTIVE_ELSEWHERE,
          `Account is already active on ${conc.activePcLabel}`,
          {
            active_pc_id: conc.activePcId,
            active_pc_label: conc.activePcLabel,
            source_offline: conc.sourceOffline,
          },
        );
      }

      const endsAt = new Date(now.getTime() + account.balanceSeconds * 1000);
      const [created] = await tx
        .insert(sessions)
        .values({
          shopId,
          type: "member",
          customerAccountId: account.id,
          currentPcId: pcId,
          status: "active",
          remainingSeconds: account.balanceSeconds,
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
        id: created!.id,
        type: "member" as const,
        status: "active" as const,
        remaining_seconds: account.balanceSeconds,
        member_username: account.username,
      };
    });

    await emitSignal(pcId, "session");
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
