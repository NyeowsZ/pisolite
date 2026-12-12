import { and, eq, inArray, sql } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db, type AppDb } from "../db/index";
import { customerAccounts, pcs, sessions } from "../db/schema";
import { verifyPassword } from "./crypto";
import { AppError } from "./http";
import { getActiveHeartbeatCutoff } from "./slot-cap";

type DbOrTx = Pick<AppDb, "select">;

export async function verifyMember(
  shopId: string,
  username: string,
  pin: string,
  executor: DbOrTx = db,
) {
  const normalized = username.trim().toLowerCase();
  const [account] = await executor
    .select()
    .from(customerAccounts)
    .where(
      and(
        eq(customerAccounts.shopId, shopId),
        sql`lower(${customerAccounts.username}) = ${normalized}`,
      ),
    )
    .limit(1);

  if (!account) {
    return null;
  }

  const valid = await verifyPassword(pin, account.pinHash);
  if (!valid) {
    return null;
  }

  return account;
}

export function assertAccountNotBanned(
  account: typeof customerAccounts.$inferSelect,
) {
  if (account.status === "banned") {
    throw new AppError(
      API_ERROR_CODES.ACCOUNT_BANNED,
      "This account is suspended or banned",
      {
        reason: account.banReason ?? null,
        balance_seconds: account.balanceSeconds,
      },
    );
  }
}

export async function checkMemberConcurrency(
  accountId: string,
  targetPcId: string,
  now = new Date(),
  executor: DbOrTx = db,
): Promise<
  | { conflict: false }
  | {
      conflict: true;
      sessionId: string;
      activePcId: string;
      activePcLabel: string;
      sourceOffline: boolean;
    }
> {
  const [liveSession] = await executor
    .select({
      sessionId: sessions.id,
      currentPcId: sessions.currentPcId,
      pcLabel: pcs.label,
      lastHeartbeatAt: pcs.lastHeartbeatAt,
    })
    .from(sessions)
    .leftJoin(pcs, eq(sessions.currentPcId, pcs.id))
    .where(
      and(
        eq(sessions.customerAccountId, accountId),
        inArray(sessions.status, ["active", "paused"]),
      ),
    )
    .limit(1);

  if (!liveSession || !liveSession.currentPcId) {
    return { conflict: false };
  }

  if (liveSession.currentPcId === targetPcId) {
    return { conflict: false };
  }

  const cutoff = getActiveHeartbeatCutoff(now);
  const sourceOffline =
    !liveSession.lastHeartbeatAt ||
    liveSession.lastHeartbeatAt.getTime() <= cutoff.getTime();

  return {
    conflict: true,
    sessionId: liveSession.sessionId,
    activePcId: liveSession.currentPcId,
    activePcLabel: liveSession.pcLabel ?? "Unknown PC",
    sourceOffline,
  };
}
