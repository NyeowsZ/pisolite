import { inArray, sql } from "drizzle-orm";
import { after } from "next/server";
import type { OwnerRealtimeSignal } from "@pisolite/shared";
import { db, type AppDb } from "../db/index";
import { pcSignals } from "../db/schema";
import { isRealtimeEnabled, mintServiceRoleBroadcastJwt } from "./jwt";

export type PcSignalCategory = "session" | "config" | "command";

type DbOrTx = Pick<AppDb, "update">;

export async function emitMany(
  pcIds: string[],
  category: PcSignalCategory,
  executor: DbOrTx = db,
): Promise<void> {
  const uniqueIds = [...new Set(pcIds)].filter(Boolean);
  if (uniqueIds.length === 0) return;

  const now = new Date();
  if (category === "session") {
    await executor
      .update(pcSignals)
      .set({
        sessionVer: sql`${pcSignals.sessionVer} + 1`,
        updatedAt: now,
      })
      .where(inArray(pcSignals.pcId, uniqueIds));
  } else if (category === "config") {
    await executor
      .update(pcSignals)
      .set({
        configVer: sql`${pcSignals.configVer} + 1`,
        updatedAt: now,
      })
      .where(inArray(pcSignals.pcId, uniqueIds));
  } else {
    await executor
      .update(pcSignals)
      .set({
        commandVer: sql`${pcSignals.commandVer} + 1`,
        updatedAt: now,
      })
      .where(inArray(pcSignals.pcId, uniqueIds));
  }
}

export async function emitSignal(
  pcId: string,
  category: PcSignalCategory,
  executor: DbOrTx = db,
): Promise<void> {
  await emitMany([pcId], category, executor);
}

async function getBroadcastBearerToken(serviceKey: string): Promise<string> {
  if (serviceKey.startsWith("eyJ")) {
    return serviceKey;
  }
  return mintServiceRoleBroadcastJwt();
}

/**
 * Sends a thin (~120B, zero-PII) refetch signal to private channel `shop:<shopId>`
 * via Supabase HTTP Broadcast. Strictly non-fatal with a 4s timeout.
 */
export async function broadcastOwnerSignal(
  shopId: string,
  signal: Omit<OwnerRealtimeSignal, "updated_at"> & { updated_at?: string },
): Promise<boolean> {
  if (!isRealtimeEnabled()) {
    return false;
  }

  const supabaseUrl = process.env.SUPABASE_URL!.replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();

  const payload: OwnerRealtimeSignal = {
    ...signal,
    updated_at: signal.updated_at ?? new Date().toISOString(),
  };

  try {
    const bearer = await getBroadcastBearerToken(serviceKey);
    const res = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `shop:${shopId}`,
            event: payload.event,
            payload,
            private: true,
          },
        ],
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      console.warn(
        `[realtime] Broadcast failed (${res.status}) for shop:${shopId}`,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[realtime] Broadcast error for shop:${shopId}:`, err);
    return false;
  }
}

/**
 * Schedules `broadcastOwnerSignal` inside Next.js `after()` when running inside
 * a Route Handler, or falls back to non-blocking fire-and-forget in standalone scripts.
 */
export function publishOwnerSignal(
  shopId: string,
  signal: Omit<OwnerRealtimeSignal, "updated_at"> & { updated_at?: string },
): void {
  if (!isRealtimeEnabled()) return;

  try {
    after(async () => {
      await broadcastOwnerSignal(shopId, signal);
    });
  } catch {
    void broadcastOwnerSignal(shopId, signal);
  }
}
