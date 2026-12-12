import { and, eq, inArray, lte } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db, type AppDb } from "../db/index";
import {
  customerAccounts,
  pcCommands,
  pcs,
  sessions,
} from "../db/schema";
import { AppError } from "./http";
import { recordSale, recordUsage } from "./ledger";
import { emitMany, emitSignal } from "./realtime";
import { getActiveHeartbeatCutoff } from "./slot-cap";

type TxOrDb = Pick<AppDb, "select" | "insert" | "update" | "delete" | "execute">;

export function computeLiveRemainingSeconds(
  session: {
    status: string;
    remainingSeconds: number;
    endsAt: Date | null;
  },
  now = new Date(),
): number {
  if (session.status === "active" && session.endsAt) {
    return Math.max(
      0,
      Math.floor((session.endsAt.getTime() - now.getTime()) / 1000),
    );
  }
  return Math.max(0, session.remainingSeconds);
}

/**
 * Lazily finalizes any `status = 'active' AND ends_at <= now` sessions for a shop
 * (optionally scoped to a single PC or customer account).
 */
export async function settleExpiredSessions(
  shopId: string,
  options?: { pcId?: string; accountId?: string; now?: Date },
  executor?: TxOrDb,
): Promise<number> {
  const now = options?.now ?? new Date();

  const run = async (tx: TxOrDb) => {
    const conditions = [
      eq(sessions.shopId, shopId),
      eq(sessions.status, "active"),
      lte(sessions.endsAt, now),
    ];
    if (options?.pcId) conditions.push(eq(sessions.currentPcId, options.pcId));
    if (options?.accountId) {
      conditions.push(eq(sessions.customerAccountId, options.accountId));
    }

    const expired = await tx
      .select()
      .from(sessions)
      .where(and(...conditions));

    for (const s of expired) {
      const effectiveEnd = s.endsAt ?? now;

      await tx
        .update(sessions)
        .set({
          status: "ended",
          remainingSeconds: 0,
          endedAt: effectiveEnd,
          segmentStartedAt: null,
        })
        .where(eq(sessions.id, s.id));

      if (s.currentPcId) {
        await tx
          .update(pcs)
          .set({ activeSessionId: null })
          .where(
            and(eq(pcs.id, s.currentPcId), eq(pcs.activeSessionId, s.id)),
          );
      }

      if (s.type === "member" && s.customerAccountId) {
        await tx
          .update(customerAccounts)
          .set({ balanceSeconds: 0, updatedAt: now })
          .where(eq(customerAccounts.id, s.customerAccountId));
      }

      if (s.segmentStartedAt && s.currentPcId) {
        await recordUsage(
          {
            shopId: s.shopId,
            pcId: s.currentPcId,
            sessionId: s.id,
            customerAccountId: s.customerAccountId,
            sessionType: s.type === "member" ? "member" : "guest",
            startedAt: s.segmentStartedAt,
            endedAt: effectiveEnd,
          },
          tx,
        );
      }
    }

    return expired.length;
  };

  if (executor) return run(executor);
  return db.transaction(async (tx) => run(tx));
}

export async function grantGuestTime(params: {
  shopId: string;
  pcId: string;
  minutes: number;
  amountPesos: number;
  presetSnapshot?: Record<string, unknown> | null;
  idempotencyKey?: string | null;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const addedSeconds = params.minutes * 60;

  const result = await db.transaction(async (tx) => {
    await settleExpiredSessions(params.shopId, { pcId: params.pcId, now }, tx);

    const [pc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.pcId), eq(pcs.shopId, params.shopId)))
      .limit(1);

    if (!pc || pc.unlinkedAt !== null) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "PC not found");
    }
    if (pc.isMaintenance) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "Cannot grant guest time while PC is in maintenance mode",
      );
    }

    let currentSession: typeof sessions.$inferSelect | null = null;
    if (pc.activeSessionId) {
      const [s] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, pc.activeSessionId))
        .limit(1);
      currentSession = s ?? null;
    }

    if (
      currentSession &&
      (currentSession.status === "active" || currentSession.status === "paused")
    ) {
      if (currentSession.type !== "guest") {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "PC currently has an active member session",
        );
      }

      const sale = await recordSale(
        {
          shopId: params.shopId,
          amountPesos: params.amountPesos,
          minutesGranted: params.minutes,
          source: "manual_cash",
          targetType: "guest_session",
          presetSnapshot: params.presetSnapshot,
          sessionId: currentSession.id,
          pcId: params.pcId,
          idempotencyKey: params.idempotencyKey,
          createdAt: now,
        },
        tx,
      );

      // If this was a duplicate idempotency_key retry on a paid grant, don't double-add time
      if (params.amountPesos > 0 && params.idempotencyKey && !sale.inserted) {
        return {
          id: currentSession.id,
          status: currentSession.status,
          remaining_seconds: computeLiveRemainingSeconds(currentSession, now),
        };
      }

      if (currentSession.status === "paused") {
        const nextRemaining = currentSession.remainingSeconds + addedSeconds;
        await tx
          .update(sessions)
          .set({ remainingSeconds: nextRemaining })
          .where(eq(sessions.id, currentSession.id));

        return {
          id: currentSession.id,
          status: "paused" as const,
          remaining_seconds: nextRemaining,
        };
      }

      const currentRemaining = computeLiveRemainingSeconds(currentSession, now);
      const nextRemaining = currentRemaining + addedSeconds;
      const nextEndsAt = new Date(now.getTime() + nextRemaining * 1000);

      await tx
        .update(sessions)
        .set({
          remainingSeconds: nextRemaining,
          endsAt: nextEndsAt,
        })
        .where(eq(sessions.id, currentSession.id));

      return {
        id: currentSession.id,
        status: "active" as const,
        remaining_seconds: nextRemaining,
      };
    }

    // Create a brand new guest session
    const endsAt = new Date(now.getTime() + addedSeconds * 1000);
    const [created] = await tx
      .insert(sessions)
      .values({
        shopId: params.shopId,
        type: "guest",
        currentPcId: params.pcId,
        status: "active",
        remainingSeconds: addedSeconds,
        endsAt,
        startedAt: now,
        segmentStartedAt: now,
      })
      .returning();

    await tx
      .update(pcs)
      .set({ activeSessionId: created!.id })
      .where(eq(pcs.id, params.pcId));

    await recordSale(
      {
        shopId: params.shopId,
        amountPesos: params.amountPesos,
        minutesGranted: params.minutes,
        source: "manual_cash",
        targetType: "guest_session",
        presetSnapshot: params.presetSnapshot,
        sessionId: created!.id,
        pcId: params.pcId,
        idempotencyKey: params.idempotencyKey,
        createdAt: now,
      },
      tx,
    );

    return {
      id: created!.id,
      status: "active" as const,
      remaining_seconds: addedSeconds,
    };
  });

  await emitSignal(params.pcId, "session");
  return result;
}

export async function pauseOrResumeSession(params: {
  shopId: string;
  pcId: string;
  paused: boolean;
  now?: Date;
}) {
  const now = params.now ?? new Date();

  const result = await db.transaction(async (tx) => {
    await settleExpiredSessions(params.shopId, { pcId: params.pcId, now }, tx);

    const [pc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.pcId), eq(pcs.shopId, params.shopId)))
      .limit(1);

    if (!pc || !pc.activeSessionId) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "No active or paused session on this PC",
      );
    }

    const [session] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.id, pc.activeSessionId))
      .limit(1);

    if (
      !session ||
      (session.status !== "active" && session.status !== "paused")
    ) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "No active or paused session on this PC",
      );
    }

    // Idempotent no-op if already in requested state
    if (params.paused && session.status === "paused") {
      return {
        id: session.id,
        status: "paused" as const,
        remaining_seconds: session.remainingSeconds,
        changed: false,
      };
    }
    if (!params.paused && session.status === "active") {
      return {
        id: session.id,
        status: "active" as const,
        remaining_seconds: computeLiveRemainingSeconds(session, now),
        changed: false,
      };
    }

    if (params.paused) {
      const remaining = computeLiveRemainingSeconds(session, now);
      if (session.segmentStartedAt) {
        await recordUsage(
          {
            shopId: session.shopId,
            pcId: params.pcId,
            sessionId: session.id,
            customerAccountId: session.customerAccountId,
            sessionType: session.type === "member" ? "member" : "guest",
            startedAt: session.segmentStartedAt,
            endedAt: now,
          },
          tx,
        );
      }
      await tx
        .update(sessions)
        .set({
          status: "paused",
          remainingSeconds: remaining,
          endsAt: null,
          segmentStartedAt: null,
        })
        .where(eq(sessions.id, session.id));

      return {
        id: session.id,
        status: "paused" as const,
        remaining_seconds: remaining,
        changed: true,
      };
    }

    // Resume
    const endsAt = new Date(now.getTime() + session.remainingSeconds * 1000);
    await tx
      .update(sessions)
      .set({
        status: "active",
        endsAt,
        segmentStartedAt: now,
      })
      .where(eq(sessions.id, session.id));

    return {
      id: session.id,
      status: "active" as const,
      remaining_seconds: session.remainingSeconds,
      changed: true,
    };
  });

  if (result.changed) {
    await emitSignal(params.pcId, "session");
  }
  return result;
}

export async function transferGuestSession(params: {
  shopId: string;
  fromPcId: string;
  toPcId: string;
  now?: Date;
}) {
  if (params.fromPcId === params.toPcId) {
    throw new AppError(
      API_ERROR_CODES.INVALID_STATE,
      "Cannot transfer a session to the same PC",
    );
  }
  const now = params.now ?? new Date();

  const result = await db.transaction(async (tx) => {
    await settleExpiredSessions(params.shopId, { pcId: params.fromPcId, now }, tx);
    await settleExpiredSessions(params.shopId, { pcId: params.toPcId, now }, tx);

    const [fromPc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.fromPcId), eq(pcs.shopId, params.shopId)))
      .limit(1);
    const [toPc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.toPcId), eq(pcs.shopId, params.shopId)))
      .limit(1);

    if (!fromPc || fromPc.unlinkedAt !== null) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Source PC not found");
    }
    if (!toPc || toPc.unlinkedAt !== null) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Target PC not found");
    }
    if (!fromPc.activeSessionId) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "Source PC has no active session to transfer",
      );
    }
    if (toPc.activeSessionId || toPc.isMaintenance) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "Target PC is not idle",
      );
    }

    const [session] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.id, fromPc.activeSessionId))
      .limit(1);

    if (
      !session ||
      (session.status !== "active" && session.status !== "paused")
    ) {
      throw new AppError(
        API_ERROR_CODES.INVALID_STATE,
        "Source PC has no live session to transfer",
      );
    }

    if (session.segmentStartedAt) {
      await recordUsage(
        {
          shopId: session.shopId,
          pcId: params.fromPcId,
          sessionId: session.id,
          customerAccountId: session.customerAccountId,
          sessionType: session.type === "member" ? "member" : "guest",
          startedAt: session.segmentStartedAt,
          endedAt: now,
        },
        tx,
      );
    }

    const remaining = computeLiveRemainingSeconds(session, now);
    await tx
      .update(pcs)
      .set({ activeSessionId: null })
      .where(eq(pcs.id, params.fromPcId));

    await tx
      .update(sessions)
      .set({
        currentPcId: params.toPcId,
        remainingSeconds: remaining,
        endsAt:
          session.status === "active"
            ? new Date(now.getTime() + remaining * 1000)
            : null,
        segmentStartedAt: session.status === "active" ? now : null,
      })
      .where(eq(sessions.id, session.id));

    await tx
      .update(pcs)
      .set({ activeSessionId: session.id })
      .where(eq(pcs.id, params.toPcId));

    const cutoff = getActiveHeartbeatCutoff(now);
    const sourceWasOffline =
      !fromPc.lastHeartbeatAt ||
      fromPc.lastHeartbeatAt.getTime() <= cutoff.getTime();

    return {
      session_id: session.id,
      remaining_seconds: remaining,
      source_was_offline: sourceWasOffline,
    };
  });

  await emitMany([params.fromPcId, params.toPcId], "session");
  return result;
}

export async function endSession(params: {
  shopId: string;
  pcId: string;
  reasonStatus?: "ended" | "kicked";
  now?: Date;
  executor?: TxOrDb;
}) {
  const now = params.now ?? new Date();
  const reasonStatus = params.reasonStatus ?? "kicked";

  const run = async (tx: TxOrDb) => {
    const [pc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.pcId), eq(pcs.shopId, params.shopId)))
      .limit(1);

    if (!pc || !pc.activeSessionId) {
      return { ended: false, balanceSeconds: null as number | null };
    }

    const [session] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.id, pc.activeSessionId))
      .limit(1);

    if (
      !session ||
      (session.status !== "active" && session.status !== "paused")
    ) {
      await tx
        .update(pcs)
        .set({ activeSessionId: null })
        .where(eq(pcs.id, params.pcId));
      return { ended: false, balanceSeconds: null as number | null };
    }

    const remaining = computeLiveRemainingSeconds(session, now);

    if (session.segmentStartedAt) {
      await recordUsage(
        {
          shopId: session.shopId,
          pcId: params.pcId,
          sessionId: session.id,
          customerAccountId: session.customerAccountId,
          sessionType: session.type === "member" ? "member" : "guest",
          startedAt: session.segmentStartedAt,
          endedAt: now,
        },
        tx,
      );
    }

    await tx
      .update(sessions)
      .set({
        status: reasonStatus,
        remainingSeconds: remaining,
        endsAt: null,
        segmentStartedAt: null,
        endedAt: now,
      })
      .where(eq(sessions.id, session.id));

    await tx
      .update(pcs)
      .set({ activeSessionId: null })
      .where(eq(pcs.id, params.pcId));

    let balanceSeconds: number | null = null;
    if (session.type === "member" && session.customerAccountId) {
      balanceSeconds = remaining;
      await tx
        .update(customerAccounts)
        .set({ balanceSeconds: remaining, updatedAt: now })
        .where(eq(customerAccounts.id, session.customerAccountId));
    }

    return { ended: true, balanceSeconds };
  };

  if (params.executor) {
    return run(params.executor);
  }
  const res = await db.transaction(async (tx) => run(tx));
  if (res.ended) {
    await emitSignal(params.pcId, "session");
  }
  return res;
}

export async function clearBrownoutSession(
  shopId: string,
  pcId: string,
  now = new Date(),
  executor?: TxOrDb,
) {
  const run = async (tx: TxOrDb) => {
    await tx
      .update(pcCommands)
      .set({ status: "expired" })
      .where(and(eq(pcCommands.pcId, pcId), eq(pcCommands.status, "pending")));

    return endSession({
      shopId,
      pcId,
      reasonStatus: "ended",
      now,
      executor: tx,
    });
  };

  if (executor) return run(executor);
  return db.transaction(async (tx) => run(tx));
}

export async function setMaintenance(params: {
  shopId: string;
  pcId: string;
  enabled: boolean;
  now?: Date;
}) {
  const now = params.now ?? new Date();

  const outcome = await db.transaction(async (tx) => {
    await settleExpiredSessions(params.shopId, { pcId: params.pcId, now }, tx);

    const [pc] = await tx
      .select()
      .from(pcs)
      .where(and(eq(pcs.id, params.pcId), eq(pcs.shopId, params.shopId)))
      .limit(1);

    if (!pc || pc.unlinkedAt !== null) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "PC not found");
    }

    if (params.enabled) {
      if (pc.isMaintenance) {
        return { changed: false, queuedLockNow: false };
      }
      if (pc.activeSessionId) {
        await endSession({
          shopId: params.shopId,
          pcId: params.pcId,
          reasonStatus: "kicked",
          now,
          executor: tx,
        });
      }
      await tx
        .update(pcs)
        .set({ isMaintenance: true, maintenanceStartedAt: now })
        .where(eq(pcs.id, params.pcId));
      return { changed: true, queuedLockNow: false };
    }

    // Disabling maintenance
    if (!pc.isMaintenance) {
      // Remote exit of local recovery-password maintenance
      if (pc.lastLocalState === "maintenance") {
        await tx.insert(pcCommands).values({
          pcId: params.pcId,
          action: "lock_now",
          status: "pending",
          createdAt: now,
        });
        return { changed: false, queuedLockNow: true };
      }
      return { changed: false, queuedLockNow: false };
    }

    if (pc.maintenanceStartedAt) {
      await recordUsage(
        {
          shopId: params.shopId,
          pcId: params.pcId,
          sessionType: "maintenance",
          startedAt: pc.maintenanceStartedAt,
          endedAt: now,
        },
        tx,
      );
    }

    await tx
      .update(pcs)
      .set({ isMaintenance: false, maintenanceStartedAt: null })
      .where(eq(pcs.id, params.pcId));

    return { changed: true, queuedLockNow: false };
  });

  if (outcome.changed) {
    await emitSignal(params.pcId, "session");
  }
  if (outcome.queuedLockNow) {
    await emitSignal(params.pcId, "command");
  }
  return outcome;
}
