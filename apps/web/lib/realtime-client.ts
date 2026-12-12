import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type {
  OwnerRealtimeEventType,
  OwnerRealtimeSignal,
  PcDto,
} from "@pisolite/shared";
import { ApiClientError, ownerApi } from "./api-client";

export type RealtimeConnectionMode =
  | "idle"
  | "connecting"
  | "connected"
  | "polling_fallback"
  | "disabled";

export type OwnerQueryDomain = "pcs" | "accounts" | "shop" | "sales" | "usage";

export interface RealtimeStatusSnapshot {
  mode: RealtimeConnectionMode;
  channel: string | null;
  expiresAt: string | null;
  reason: string | null;
}

export interface OwnerRealtimeCallbacks {
  onEvents: (events: OwnerRealtimeEventType[]) => void;
  onReconnected?: () => void;
  onStatusChange: (status: RealtimeStatusSnapshot) => void;
  onUnauthorized?: () => void;
}

const OWNER_EVENTS: OwnerRealtimeEventType[] = [
  "pc_updated",
  "account_updated",
  "shop_updated",
  "sales_updated",
];

/**
 * Maps thin Pub/Sub broadcast events strictly to the affected HTTPS API query domains.
 */
export function mapRealtimeEventsToDomains(
  events: ReadonlyArray<OwnerRealtimeEventType>,
): OwnerQueryDomain[] {
  const domains = new Set<OwnerQueryDomain>();
  for (const evt of events) {
    if (evt === "pc_updated") {
      domains.add("pcs");
      domains.add("usage");
    } else if (evt === "account_updated") {
      domains.add("accounts");
    } else if (evt === "shop_updated") {
      domains.add("shop");
    } else if (evt === "sales_updated") {
      domains.add("sales");
    }
  }
  return Array.from(domains);
}

/**
 * Prevents dual client/server refresh logic after admin mutations:
 * - When WS is connected, arm a short safety fallback timer (~2s) per affected domain.
 * - As soon as the server's WS broadcast event arrives, cancel the armed timer so ONLY
 *   the WS event triggers the HTTPS API route refetch.
 * - If a WS packet is genuinely lost or delayed, the safety timer fires once to keep UI fresh.
 */
export class MutationSafetyFallback {
  private timers = new Map<OwnerQueryDomain, ReturnType<typeof setTimeout>>();

  public arm(
    domains: ReadonlyArray<OwnerQueryDomain>,
    onFallback: (domain: OwnerQueryDomain) => void,
    delayMs = 2000,
  ): void {
    for (const domain of domains) {
      const existing = this.timers.get(domain);
      if (existing) clearTimeout(existing);
      const handle = setTimeout(() => {
        this.timers.delete(domain);
        onFallback(domain);
      }, delayMs);
      this.timers.set(domain, handle);
    }
  }

  public acknowledgeDomains(domains: ReadonlyArray<OwnerQueryDomain>): void {
    for (const domain of domains) {
      const existing = this.timers.get(domain);
      if (existing) {
        clearTimeout(existing);
        this.timers.delete(domain);
      }
    }
  }

  public acknowledgeEvents(events: ReadonlyArray<OwnerRealtimeEventType>): void {
    this.acknowledgeDomains(mapRealtimeEventsToDomains(events));
  }

  public pendingCount(): number {
    return this.timers.size;
  }

  public clear(): void {
    for (const handle of this.timers.values()) {
      clearTimeout(handle);
    }
    this.timers.clear();
  }
}

export const HEARTBEAT_ZOMBIE_THRESHOLD_MS = 95_000;
const STALE_HEARTBEAT_COOLDOWN_MS = 30_000;
const EXPIRED_SESSION_COOLDOWN_MS = 15_000;

/**
 * Pure boundary detector for silent events that never hit an API route:
 * 1. A previously-online PC stops heartbeating for >95s (power loss / ISP drop).
 * 2. An active session's live countdown hits 00:00:00 on the client clock.
 */
export function detectBoundaryRefetches(params: {
  pcs: ReadonlyArray<PcDto>;
  getLiveRemaining: (pc: PcDto) => number;
  nowMs: number;
  cooldowns: Map<string, number>;
}): { staleHeartbeatPcIds: string[]; expiredSessionPcIds: string[] } {
  const { pcs, getLiveRemaining, nowMs, cooldowns } = params;
  const staleHeartbeatPcIds: string[] = [];
  const expiredSessionPcIds: string[] = [];

  for (const pc of pcs) {
    // 1. Silent power/network disconnect: PC still marked online locally, heartbeat >95s old
    if (pc.status !== "offline" && pc.last_heartbeat_at) {
      const hbMs = Date.parse(pc.last_heartbeat_at);
      if (
        !Number.isNaN(hbMs) &&
        nowMs - hbMs >= HEARTBEAT_ZOMBIE_THRESHOLD_MS
      ) {
        const key = `hb:${pc.id}`;
        const last = cooldowns.get(key) ?? 0;
        if (nowMs - last >= STALE_HEARTBEAT_COOLDOWN_MS) {
          cooldowns.set(key, nowMs);
          staleHeartbeatPcIds.push(pc.id);
        }
      }
    }

    // 2. Active session countdown reached 00:00:00
    if (pc.active_session && pc.active_session.status === "active") {
      if (getLiveRemaining(pc) <= 0) {
        const key = `exp:${pc.active_session.id}`;
        const last = cooldowns.get(key) ?? 0;
        if (nowMs - last >= EXPIRED_SESSION_COOLDOWN_MS) {
          cooldowns.set(key, nowMs);
          expiredSessionPcIds.push(pc.id);
        }
      }
    }
  }

  return { staleHeartbeatPcIds, expiredSessionPcIds };
}

/**
 * Manages the Owner private Supabase Realtime Broadcast channel (`shop:<shop_id>`).
 * - Designed for strict Fetch -> Subscribe -> PubSub-driven HTTPS Refetch flow
 * - Exchanges Owner Bearer JWT via POST /api/owner/realtime/token
 * - Uses `persistSession: false` + `realtime.setAuth(token)`
 * - Coalesces burst signals over 150ms for snappy UI updates
 * - Distinguishes initial SUBSCRIBED (no redundant fetch) vs reconnect SUBSCRIBED (fires onReconnected)
 * - Proactively renews short-lived tokens before `expires_at`
 * - Falls back cleanly to adaptive polling when unconfigured or when server returns 503
 */
export class OwnerRealtimeController {
  private epoch = 0;
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingEvents = new Set<OwnerRealtimeEventType>();
  private reconnectAttempt = 0;
  private hasEverSubscribed = false;
  private needsReconnectCatchup = false;
  private currentToken: string | null = null;
  private callbacks: OwnerRealtimeCallbacks;

  constructor(callbacks: OwnerRealtimeCallbacks) {
    this.callbacks = callbacks;
  }

  public start(ownerToken: string): void {
    this.stop();
    this.currentToken = ownerToken;
    const myEpoch = ++this.epoch;
    this.reconnectAttempt = 0;
    this.hasEverSubscribed = false;
    this.needsReconnectCatchup = false;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

    if (!supabaseUrl || !supabaseAnonKey) {
      this.emitStatus({
        mode: "disabled",
        channel: null,
        expiresAt: null,
        reason: "NEXT_PUBLIC_SUPABASE_* not set — polling fallback active",
      });
      return;
    }

    void this.connect(myEpoch, ownerToken, supabaseUrl, supabaseAnonKey);
  }

  public stop(): void {
    this.epoch += 1;
    this.currentToken = null;
    this.hasEverSubscribed = false;
    this.needsReconnectCatchup = false;
    this.clearTimers();
    this.pendingEvents.clear();
    this.teardownSocket();
    this.emitStatus({
      mode: "idle",
      channel: null,
      expiresAt: null,
      reason: null,
    });
  }

  private emitStatus(status: RealtimeStatusSnapshot): void {
    this.callbacks.onStatusChange(status);
  }

  private clearTimers(): void {
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private teardownSocket(): void {
    if (this.client && this.channel) {
      try {
        void this.client.removeChannel(this.channel);
      } catch {
        // Ignore teardown errors
      }
    }
    this.channel = null;
    this.client = null;
  }

  private queueEvent(event: OwnerRealtimeEventType): void {
    this.pendingEvents.add(event);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.pendingEvents.size === 0) return;
      const batch = Array.from(this.pendingEvents);
      this.pendingEvents.clear();
      this.callbacks.onEvents(batch);
    }, 150);
  }

  private scheduleReconnect(
    myEpoch: number,
    ownerToken: string,
    supabaseUrl: string,
    supabaseAnonKey: string,
  ): void {
    if (myEpoch !== this.epoch) return;
    if (this.reconnectTimer) return;
    const baseMs = Math.min(30_000, 1500 * Math.pow(2, this.reconnectAttempt));
    const jitterMs = Math.floor(Math.random() * 500);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (myEpoch !== this.epoch || !this.currentToken) return;
      void this.connect(myEpoch, ownerToken, supabaseUrl, supabaseAnonKey);
    }, baseMs + jitterMs);
  }

  private scheduleTokenRenewal(
    myEpoch: number,
    ownerToken: string,
    expiresAtIso: string,
  ): void {
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }
    const expMs = Date.parse(expiresAtIso);
    if (Number.isNaN(expMs)) return;

    const delayMs = Math.max(30_000, expMs - Date.now() - 5 * 60 * 1000);
    this.renewTimer = setTimeout(async () => {
      if (myEpoch !== this.epoch || !this.client) return;
      try {
        const res = await ownerApi.mintRealtimeToken({
          token: ownerToken,
          onUnauthorized: this.callbacks.onUnauthorized,
        });
        if (myEpoch !== this.epoch || !this.client) return;
        await this.client.realtime.setAuth(res.token);
        if (myEpoch !== this.epoch || !this.client) return;
        this.emitStatus({
          mode: "connected",
          channel: res.channel,
          expiresAt: res.expires_at,
          reason: null,
        });
        this.scheduleTokenRenewal(myEpoch, ownerToken, res.expires_at);
      } catch (err) {
        if (myEpoch !== this.epoch) return;
        if (err instanceof ApiClientError && err.status === 503) {
          this.teardownSocket();
          this.emitStatus({
            mode: "disabled",
            channel: null,
            expiresAt: null,
            reason: "Realtime disabled on server (503) — polling fallback active",
          });
        }
      }
    }, delayMs);
  }

  private async connect(
    myEpoch: number,
    ownerToken: string,
    supabaseUrl: string,
    supabaseAnonKey: string,
  ): Promise<void> {
    this.emitStatus({
      mode: "connecting",
      channel: null,
      expiresAt: null,
      reason: null,
    });

    try {
      const tokenRes = await ownerApi.mintRealtimeToken({
        token: ownerToken,
        onUnauthorized: this.callbacks.onUnauthorized,
      });
      if (myEpoch !== this.epoch) return;

      this.teardownSocket();

      const client = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      await client.realtime.setAuth(tokenRes.token);
      if (myEpoch !== this.epoch) return;

      const channel = client.channel(tokenRes.channel, {
        config: { private: true },
      });

      for (const evt of OWNER_EVENTS) {
        channel.on("broadcast", { event: evt }, (msg) => {
          if (myEpoch !== this.epoch) return;
          const payload = msg?.payload as
            | Partial<OwnerRealtimeSignal>
            | undefined;
          this.queueEvent(payload?.event ?? evt);
        });
      }

      this.client = client;
      this.channel = channel;

      channel.subscribe((status) => {
        if (myEpoch !== this.epoch) return;
        if (status === "SUBSCRIBED") {
          const isReconnect =
            this.hasEverSubscribed || this.needsReconnectCatchup;
          this.hasEverSubscribed = true;
          this.needsReconnectCatchup = false;
          this.reconnectAttempt = 0;
          this.emitStatus({
            mode: "connected",
            channel: tokenRes.channel,
            expiresAt: tokenRes.expires_at,
            reason: null,
          });
          this.scheduleTokenRenewal(myEpoch, ownerToken, tokenRes.expires_at);
          if (isReconnect) {
            this.callbacks.onReconnected?.();
          }
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          this.needsReconnectCatchup = true;
          this.emitStatus({
            mode: "polling_fallback",
            channel: tokenRes.channel,
            expiresAt: tokenRes.expires_at,
            reason: `Broadcast ${status.toLowerCase()} — polling fallback active`,
          });
          this.scheduleReconnect(
            myEpoch,
            ownerToken,
            supabaseUrl,
            supabaseAnonKey,
          );
        }
      });
    } catch (err) {
      if (myEpoch !== this.epoch) return;
      if (err instanceof ApiClientError && err.status === 503) {
        this.emitStatus({
          mode: "disabled",
          channel: null,
          expiresAt: null,
          reason: "Realtime disabled (503) — polling fallback active",
        });
        return;
      }
      if (err instanceof ApiClientError && err.status === 401) {
        return;
      }
      this.needsReconnectCatchup = true;
      this.emitStatus({
        mode: "polling_fallback",
        channel: null,
        expiresAt: null,
        reason: "Realtime unavailable — polling fallback active",
      });
      this.scheduleReconnect(myEpoch, ownerToken, supabaseUrl, supabaseAnonKey);
    }
  }
}
