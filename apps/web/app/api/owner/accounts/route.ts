import { and, asc, eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, ownerCreateAccountSchema } from "@pisolite/shared";
import { db } from "@/db";
import { customerAccounts, pcs, sessions } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { isUniqueViolation } from "@/lib/db-errors";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { recordSale } from "@/lib/ledger";
import { publishOwnerSignal } from "@/lib/realtime";
import {
  computeLiveRemainingSeconds,
  settleExpiredSessions,
} from "@/lib/session-engine";

export async function GET(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const now = new Date();
    await settleExpiredSessions(shopId, { now });

    const accounts = await db
      .select()
      .from(customerAccounts)
      .where(eq(customerAccounts.shopId, shopId))
      .orderBy(asc(customerAccounts.username));

    const liveSessions = await db
      .select({
        accountId: sessions.customerAccountId,
        status: sessions.status,
        remainingSeconds: sessions.remainingSeconds,
        endsAt: sessions.endsAt,
        pcLabel: pcs.label,
      })
      .from(sessions)
      .leftJoin(pcs, eq(sessions.currentPcId, pcs.id))
      .where(
        and(
          eq(sessions.shopId, shopId),
          inArray(sessions.status, ["active", "paused"]),
        ),
      );

    const liveByAccount = new Map(
      liveSessions
        .filter((s) => s.accountId !== null)
        .map((s) => [s.accountId!, s]),
    );

    return jsonOk({
      accounts: accounts.map((a) => {
        const live = liveByAccount.get(a.id);
        const balanceSeconds = live
          ? computeLiveRemainingSeconds(live, now)
          : a.balanceSeconds;

        return {
          id: a.id,
          username: a.username,
          balance_seconds: balanceSeconds,
          status: a.status,
          ban_reason: a.banReason,
          active_pc_label: live?.pcLabel ?? null,
        };
      }),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const body = ownerCreateAccountSchema.parse(await request.json());

    const pinHash = await hashPassword(body.pin);
    const initialMinutes = body.initial_minutes ?? 0;
    const amountPesos = body.amount_pesos ?? 0;

    let created: typeof customerAccounts.$inferSelect;
    try {
      const [row] = await db.transaction(async (tx) => {
        const [acct] = await tx
          .insert(customerAccounts)
          .values({
            shopId,
            username: body.username,
            pinHash,
            balanceSeconds: initialMinutes * 60,
          })
          .returning();

        if (initialMinutes > 0 && amountPesos > 0) {
          await recordSale(
            {
              shopId,
              amountPesos,
              minutesGranted: initialMinutes,
              source: "manual_cash",
              targetType: "account_topup",
              customerAccountId: acct!.id,
              presetSnapshot: body.preset_snapshot ?? null,
            },
            tx,
          );
        }

        return [acct!];
      });
      created = row!;
    } catch (err) {
      if (
        isUniqueViolation(err, "customer_accounts_shop_username_lower_uniq")
      ) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          "A customer account with that username already exists",
        );
      }
      throw err;
    }

    publishOwnerSignal(shopId, {
      event: "account_updated",
      account_id: created.id,
    });
    if (initialMinutes > 0 && amountPesos > 0) {
      publishOwnerSignal(shopId, { event: "sales_updated" });
    }

    return jsonOk(
      {
        account: {
          id: created.id,
          username: created.username,
          balance_seconds: created.balanceSeconds,
          status: created.status,
          ban_reason: created.banReason,
          active_pc_label: null,
        },
      },
      201,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
