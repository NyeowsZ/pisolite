import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, pcMemberChangePinSchema } from "@pisolite/shared";
import { db } from "@/db";
import { customerAccounts, pcs, sessions } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import {
  assertNotRateLimited,
  clearRateLimit,
  recordRateLimitFailure,
} from "@/lib/rate-limit";
import { settleExpiredSessions } from "@/lib/session-engine";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    const body = pcMemberChangePinSchema.parse(await request.json());
    const now = new Date();

    await settleExpiredSessions(shopId, { pcId, now });

    const [pc] = await db.select().from(pcs).where(eq(pcs.id, pcId)).limit(1);
    if (!pc?.activeSessionId) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "No active member session on this PC",
      );
    }

    const [sess] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, pc.activeSessionId))
      .limit(1);

    if (
      !sess ||
      sess.type !== "member" ||
      !sess.customerAccountId ||
      (sess.status !== "active" && sess.status !== "paused")
    ) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "No active member session on this PC",
      );
    }

    const rlKey = `member_pin:${pcId}:${sess.customerAccountId}`;
    await assertNotRateLimited(rlKey);

    const [account] = await db
      .select()
      .from(customerAccounts)
      .where(eq(customerAccounts.id, sess.customerAccountId))
      .limit(1);

    if (!account) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Account not found");
    }

    const valid = await verifyPassword(body.current_pin, account.pinHash);
    if (!valid) {
      await recordRateLimitFailure(rlKey);
      throw new AppError(
        API_ERROR_CODES.UNAUTHORIZED,
        "Current PIN is incorrect",
      );
    }

    await clearRateLimit(rlKey);
    const newHash = await hashPassword(body.new_pin);
    await db
      .update(customerAccounts)
      .set({ pinHash: newHash, updatedAt: now })
      .where(eq(customerAccounts.id, account.id));

    return jsonOk({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
