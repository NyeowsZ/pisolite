import { and, eq, lte, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { pcHandshakeSchema } from "@pisolite/shared";
import { db } from "@/db";
import {
  customerAccounts,
  pcCommands,
  pcPairingTokens,
  pcSignals,
  pcs,
  sessions,
  shops,
  timeLogs,
} from "@/db/schema";
import { handleRouteError, jsonOk } from "@/lib/http";
import { isRealtimeEnabled, mintPcSignalToken } from "@/lib/jwt";
import { recordUsage } from "@/lib/ledger";
import { verifyPcRequest } from "@/lib/pc-auth";
import { publishOwnerSignal } from "@/lib/realtime";
import {
  clearBrownoutSession,
  computeLiveRemainingSeconds,
  settleExpiredSessions,
} from "@/lib/session-engine";
import { enforceSlotCap } from "@/lib/slot-cap";

const COMMAND_EXPIRE_MS = 2 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId, pc } = await verifyPcRequest(request);
    const body = pcHandshakeSchema.parse(await request.json());
    const now = new Date();
    const prevLastHeartbeatAt = pc.lastHeartbeatAt;

    // Step 2: Settle pending_member_logout BEFORE settleExpiredSessions and BEFORE slotCap
    if (body.pending_member_logout) {
      const pending = body.pending_member_logout;
      await db.transaction(async (tx) => {
        const [sess] = await tx
          .select()
          .from(sessions)
          .where(
            and(
              eq(sessions.id, pending.session_id),
              eq(sessions.shopId, shopId),
              eq(sessions.type, "member"),
            ),
          )
          .limit(1);

        if (!sess || !sess.customerAccountId) return;

        if (sess.status === "paused") {
          const clamped = Math.max(
            0,
            Math.min(pending.remaining_seconds, sess.remainingSeconds),
          );
          await tx
            .update(sessions)
            .set({
              status: "ended",
              remainingSeconds: clamped,
              endsAt: null,
              segmentStartedAt: null,
              endedAt: now,
            })
            .where(eq(sessions.id, sess.id));
          await tx
            .update(pcs)
            .set({ activeSessionId: null })
            .where(and(eq(pcs.id, pcId), eq(pcs.activeSessionId, sess.id)));
          await tx
            .update(customerAccounts)
            .set({ balanceSeconds: clamped, updatedAt: now })
            .where(eq(customerAccounts.id, sess.customerAccountId));
        } else if (sess.status === "active" && sess.endsAt) {
          const refTime = prevLastHeartbeatAt ?? sess.startedAt;
          const maxRemaining = Math.max(
            0,
            Math.floor((sess.endsAt.getTime() - refTime.getTime()) / 1000),
          );
          const clamped = Math.max(
            0,
            Math.min(pending.remaining_seconds, maxRemaining),
          );
          const rawEndMs = sess.endsAt.getTime() - clamped * 1000;
          const minEndMs = (sess.segmentStartedAt ?? sess.startedAt).getTime();
          const effectiveEnd = new Date(
            Math.max(minEndMs, Math.min(rawEndMs, now.getTime())),
          );

          if (sess.segmentStartedAt) {
            await recordUsage(
              {
                shopId,
                pcId,
                sessionId: sess.id,
                customerAccountId: sess.customerAccountId,
                sessionType: "member",
                startedAt: sess.segmentStartedAt,
                endedAt: effectiveEnd,
              },
              tx,
            );
          }

          await tx
            .update(sessions)
            .set({
              status: "ended",
              remainingSeconds: clamped,
              endsAt: null,
              segmentStartedAt: null,
              endedAt: effectiveEnd,
            })
            .where(eq(sessions.id, sess.id));
          await tx
            .update(pcs)
            .set({ activeSessionId: null })
            .where(and(eq(pcs.id, pcId), eq(pcs.activeSessionId, sess.id)));
          await tx
            .update(customerAccounts)
            .set({ balanceSeconds: clamped, updatedAt: now })
            .where(eq(customerAccounts.id, sess.customerAccountId));
        } else if (
          sess.status === "ended" &&
          sess.remainingSeconds === 0 &&
          sess.endsAt &&
          sess.endedAt &&
          sess.endedAt.getTime() === sess.endsAt.getTime() &&
          prevLastHeartbeatAt &&
          prevLastHeartbeatAt.getTime() < sess.endsAt.getTime()
        ) {
          const maxRemaining = Math.max(
            0,
            Math.floor(
              (sess.endsAt.getTime() - prevLastHeartbeatAt.getTime()) / 1000,
            ),
          );
          const clamped = Math.max(
            0,
            Math.min(pending.remaining_seconds, maxRemaining),
          );
          if (clamped > 0) {
            const effectiveEnd = new Date(
              Math.max(
                sess.startedAt.getTime(),
                sess.endsAt.getTime() - clamped * 1000,
              ),
            );
            await tx
              .update(sessions)
              .set({ remainingSeconds: clamped, endedAt: effectiveEnd })
              .where(eq(sessions.id, sess.id));
            await tx
              .update(customerAccounts)
              .set({
                balanceSeconds: sql`${customerAccounts.balanceSeconds} + ${clamped}`,
                updatedAt: now,
              })
              .where(eq(customerAccounts.id, sess.customerAccountId));
            await tx
              .update(timeLogs)
              .set({
                endedAt: effectiveEnd,
                secondsConsumed: Math.max(
                  0,
                  Math.floor(
                    (effectiveEnd.getTime() - sess.startedAt.getTime()) / 1000,
                  ),
                ),
              })
              .where(eq(timeLogs.sessionId, sess.id));
          }
        }
      });
    }

    // Steps 3, 4, 5 inside a coordinated transaction
    const snapshot = await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { pcId, now }, tx);

      // Wipe any remaining plain_device_secret_enc handoff buffer for this PC
      await tx
        .update(pcPairingTokens)
        .set({ plainDeviceSecretEnc: null })
        .where(eq(pcPairingTokens.pcId, pcId));

      await tx
        .update(pcs)
        .set({ lastLocalState: body.local_state })
        .where(eq(pcs.id, pcId));

      // Step 4: Enforce active slot cap (FOR UPDATE on shops + stamps lastHeartbeatAt = now)
      await enforceSlotCap(shopId, pcId, now, tx);

      // Step 5: Reboot vs Wi-Fi reconnect
      if (pc.lastBootId !== body.boot_id) {
        await clearBrownoutSession(shopId, pcId, now, tx);
        await tx
          .update(pcs)
          .set({ lastBootId: body.boot_id })
          .where(eq(pcs.id, pcId));
      }

      // Expire stale commands (> 2 min)
      await tx
        .update(pcCommands)
        .set({ status: "expired" })
        .where(
          and(
            eq(pcCommands.pcId, pcId),
            eq(pcCommands.status, "pending"),
            lte(pcCommands.createdAt, new Date(now.getTime() - COMMAND_EXPIRE_MS)),
          ),
        );

      const [freshPc] = await tx
        .select()
        .from(pcs)
        .where(eq(pcs.id, pcId))
        .limit(1);
      const [shop] = await tx
        .select()
        .from(shops)
        .where(eq(shops.id, shopId))
        .limit(1);
      const [sig] = await tx
        .select()
        .from(pcSignals)
        .where(eq(pcSignals.pcId, pcId))
        .limit(1);

      let activeSessionPayload: {
        id: string;
        type: "guest" | "member";
        status: "active" | "paused";
        remaining_seconds: number;
        member_username?: string | null;
      } | null = null;

      if (freshPc?.activeSessionId) {
        const [sess] = await tx
          .select({
            session: sessions,
            memberUsername: customerAccounts.username,
          })
          .from(sessions)
          .leftJoin(
            customerAccounts,
            eq(sessions.customerAccountId, customerAccounts.id),
          )
          .where(eq(sessions.id, freshPc.activeSessionId))
          .limit(1);

        if (
          sess &&
          (sess.session.status === "active" || sess.session.status === "paused")
        ) {
          activeSessionPayload = {
            id: sess.session.id,
            type: sess.session.type as "guest" | "member",
            status: sess.session.status as "active" | "paused",
            remaining_seconds: computeLiveRemainingSeconds(sess.session, now),
            member_username: sess.memberUsername ?? null,
          };
        }
      }

      const pendingCommands = await tx
        .select()
        .from(pcCommands)
        .where(and(eq(pcCommands.pcId, pcId), eq(pcCommands.status, "pending")));

      return {
        signalVersions: {
          session_ver: sig?.sessionVer ?? 0,
          config_ver: sig?.configVer ?? 0,
          command_ver: sig?.commandVer ?? 0,
        },
        session: {
          is_maintenance: freshPc?.isMaintenance ?? false,
          session: activeSessionPayload,
        },
        config: {
          shop_name: shop!.name,
          pc_label: freshPc!.label,
          keypad_number: freshPc!.keypadNumber,
          rate_presets: shop!.ratePresets,
          settings: shop!.settings,
          recovery_password_hash: shop!.recoveryPasswordHash,
        },
        commands: pendingCommands.map((c) => ({
          id: c.id,
          action: c.action,
          created_at: c.createdAt.toISOString(),
        })),
      };
    });

    let realtimeUrl: string | null = null;
    let realtimeAnonKey: string | null = null;
    let realtimeToken: string | null = null;
    let realtimeTtlSeconds = 0;

    if (isRealtimeEnabled()) {
      const minted = await mintPcSignalToken(pcId);
      const base = process.env.SUPABASE_URL!.replace(/^https?:\/\//, "").replace(
        /\/+$/,
        "",
      );
      realtimeUrl = `wss://${base}/realtime/v1/websocket`;
      realtimeAnonKey = process.env.SUPABASE_ANON_KEY ?? null;
      realtimeToken = minted.token;
      realtimeTtlSeconds = minted.ttlSeconds;
    }

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    if (body.pending_member_logout) {
      publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });
    }

    return jsonOk({
      realtime_url: realtimeUrl,
      realtime_anon_key: realtimeAnonKey,
      realtime_token: realtimeToken,
      realtime_ttl_seconds: realtimeTtlSeconds,
      pc_id: pcId,
      signal_versions: snapshot.signalVersions,
      snapshot: {
        session: snapshot.session,
        config: snapshot.config,
        commands: snapshot.commands,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
