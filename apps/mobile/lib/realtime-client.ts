import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type {
  OwnerRealtimeEventType,
  OwnerRealtimeSignal,
} from "@pisolite/shared";
import { ApiError, type RealtimeTokenResponse } from "./api-client";

export type RealtimeClientStatus =
  | "idle"
  | "connecting"
  | "subscribed"
  | "reconnecting"
  | "backgrounded"
  | "disabled_503";

export interface RealtimeStatusSnapshot {
  status: RealtimeClientStatus;
  channel: string | null;
  expiresAt: string | null;
  reason: string | null;
}

export interface SubscribedEvent {
  channel: string;
  isRejoin: boolean;
}

export interface RealtimeChannelLike {
  on: (
    type: "broadcast",
    filter: { event: string },
    callback: (msg: { payload?: unknown }) => void,
  ) => RealtimeChannelLike;
  subscribe: (callback: (status: string) => void) => RealtimeChannelLike;
}

export interface SupabaseRealtimeClientLike {
  realtime: {
    setAuth: (token: string) => Promise<void> | void;
  };
  channel: (
    name: string,
    opts?: { config: { private?: boolean } },
  ) => RealtimeChannelLike;
  removeChannel: (channel: RealtimeChannelLike) => Promise<unknown> | unknown;
}

export type SupabaseClientFactory = (
  url: string,
  anonKey: string,
) => SupabaseRealtimeClientLike;

export interface RealtimeSignalClientOptions {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  getAuthToken: () => string | null;
  mintRealtimeToken: () => Promise<RealtimeTokenResponse>;
  onUnauthorized?: () => void;
  onSignals: (
    events: OwnerRealtimeEventType[],
    signals: OwnerRealtimeSignal[],
  ) => void;
  onSubscribed?: (event: SubscribedEvent) => void;
  onStatusChange?: (snapshot: RealtimeStatusSnapshot) => void;
  createSupabaseClient?: SupabaseClientFactory;
  coalesceMs?: number;
  renewLeadMs?: number;
  minRenewDelayMs?: number;
  backoffDelaysMs?: readonly number[];
  now?: () => number;
  random?: () => number;
}

export const OWNER_REALTIME_EVENTS: readonly OwnerRealtimeEventType[] = [
  "pc_updated",
  "account_updated",
  "shop_updated",
  "sales_updated",
] as const;

export const DEFAULT_COALESCE_MS = 300;
export const DEFAULT_RENEW_LEAD_MS = 60_000;
export const DEFAULT_MIN_RENEW_DELAY_MS = 15_000;
export const DEFAULT_BACKOFF_DELAYS_MS = [
  1_000,
  2_000,
  4_000,
  8_000,
  15_000,
  30_000,
] as const;

function defaultCreateSupabaseClient(
  url: string,
  anonKey: string,
): SupabaseRealtimeClientLike {
  const client: SupabaseClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return {
    realtime: {
      setAuth: (token: string) => client.realtime.setAuth(token),
    },
    channel: (name, opts) =>
      client.channel(name, opts) as unknown as RealtimeChannelLike,
    removeChannel: (ch) =>
      client.removeChannel(ch as unknown as RealtimeChannel),
  };
}

function getHttpStatus(err: unknown): number | null {
  if (err instanceof ApiError) return err.status;
  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number"
  ) {
    return (err as { status: number }).status;
  }
  return null;
}

/**
 * React-agnostic Supabase Realtime Broadcast client for React Native / Expo.
 *
 * Enforces:
 * - Monotonic `sessionEpoch` guard across all async boundaries, timers, and listeners
 * - `persistSession: false` Supabase client with custom `realtime.setAuth(token)`
 * - Foreground-only WebSocket lifecycle (`handleBackground` / `handleForegroundResume`)
 * - Proactive short-lived custom JWT renewal before `expires_at`
 * - Graceful `503 SERVICE_UNAVAILABLE` degradation to polling without error spam
 * - Immediate `401` session teardown + `onUnauthorized` routing
 * - Capped exponential backoff with jitter on transient failures
 * - 300ms burst signal coalescing
 */
export class RealtimeSignalClient {
  private sessionEpoch = 0;
  private active = false;
  private statusSnapshot: RealtimeStatusSnapshot = {
    status: "idle",
    channel: null,
    expiresAt: null,
    reason: null,
  };

  private client: SupabaseRealtimeClientLike | null = null;
  private channel: RealtimeChannelLike | null = null;
  private tokenExpiresAtMs: number | null = null;
  private currentChannelName: string | null = null;

  private renewTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;

  private pendingEvents = new Set<OwnerRealtimeEventType>();
  private pendingSignals: OwnerRealtimeSignal[] = [];

  private reconnectAttempt = 0;
  private hasCompletedInitialJoin = false;
  private hadDropOrError = false;

  private readonly supabaseUrl: string;
  private readonly supabaseAnonKey: string;
  private readonly createSupabaseClient: SupabaseClientFactory;
  private readonly coalesceMs: number;
  private readonly renewLeadMs: number;
  private readonly minRenewDelayMs: number;
  private readonly backoffDelaysMs: readonly number[];
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(private readonly options: RealtimeSignalClientOptions) {
    this.supabaseUrl = (
      options.supabaseUrl ??
      process.env.EXPO_PUBLIC_SUPABASE_URL ??
      ""
    ).trim();
    this.supabaseAnonKey = (
      options.supabaseAnonKey ??
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
      ""
    ).trim();
    this.createSupabaseClient =
      options.createSupabaseClient ?? defaultCreateSupabaseClient;
    this.coalesceMs = options.coalesceMs ?? DEFAULT_COALESCE_MS;
    this.renewLeadMs = options.renewLeadMs ?? DEFAULT_RENEW_LEAD_MS;
    this.minRenewDelayMs =
      options.minRenewDelayMs ?? DEFAULT_MIN_RENEW_DELAY_MS;
    this.backoffDelaysMs =
      options.backoffDelaysMs ?? DEFAULT_BACKOFF_DELAYS_MS;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
  }

  public getStatus(): RealtimeStatusSnapshot {
    return this.statusSnapshot;
  }

  public getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  public isTokenExpiringSoon(): boolean {
    if (this.tokenExpiresAtMs === null) return true;
    return this.now() >= this.tokenExpiresAtMs - this.renewLeadMs;
  }

  public start(): void {
    const authToken = this.options.getAuthToken();
    if (!authToken) {
      this.stopAndResetSession();
      return;
    }

    this.active = true;
    const epoch = ++this.sessionEpoch;
    this.reconnectAttempt = 0;
    this.hasCompletedInitialJoin = false;
    this.hadDropOrError = false;
    this.clearTimers();
    this.clearPendingSignals();
    this.teardownSocket();

    if (!this.supabaseUrl || !this.supabaseAnonKey) {
      this.emitStatus({
        status: "disabled_503",
        channel: null,
        expiresAt: null,
        reason: "EXPO_PUBLIC_SUPABASE_* not configured — polling fallback active",
      });
      return;
    }

    void this.connect(epoch);
  }

  public handleBackground(): void {
    if (!this.active) return;
    this.sessionEpoch += 1;
    this.hadDropOrError = true;
    this.clearTimers();
    this.clearPendingSignals();
    this.teardownSocket();
    this.emitStatus({
      status: "backgrounded",
      channel: this.currentChannelName,
      expiresAt: this.statusSnapshot.expiresAt,
      reason: "App backgrounded — socket suspended",
    });
  }

  public handleForegroundResume(): void {
    if (!this.active) return;
    if (!this.options.getAuthToken()) {
      this.stopAndResetSession();
      return;
    }

    if (!this.supabaseUrl || !this.supabaseAnonKey) {
      this.emitStatus({
        status: "disabled_503",
        channel: null,
        expiresAt: null,
        reason: "EXPO_PUBLIC_SUPABASE_* not configured — polling fallback active",
      });
      return;
    }

    const epoch = ++this.sessionEpoch;
    this.reconnectAttempt = 0;
    this.clearTimers();
    this.clearPendingSignals();
    this.teardownSocket();

    // Always re-connect cleanly on foreground resume (also re-probes disabled_503
    // and enforces wall-clock token freshness).
    void this.connect(epoch);
  }

  public stopAndResetSession(): void {
    this.active = false;
    this.sessionEpoch += 1;
    this.reconnectAttempt = 0;
    this.hasCompletedInitialJoin = false;
    this.hadDropOrError = false;
    this.tokenExpiresAtMs = null;
    this.currentChannelName = null;
    this.clearTimers();
    this.clearPendingSignals();
    this.teardownSocket();
    this.emitStatus({
      status: "idle",
      channel: null,
      expiresAt: null,
      reason: null,
    });
  }

  private emitStatus(snapshot: RealtimeStatusSnapshot): void {
    this.statusSnapshot = snapshot;
    this.options.onStatusChange?.(snapshot);
  }

  private clearTimers(): void {
    if (this.renewTimer !== null) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.coalesceTimer !== null) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
  }

  private clearPendingSignals(): void {
    this.pendingEvents.clear();
    this.pendingSignals = [];
  }

  private teardownSocket(): void {
    if (this.client && this.channel) {
      try {
        void this.client.removeChannel(this.channel);
      } catch {
        // Ignore teardown errors on already-closed sockets
      }
    }
    this.channel = null;
    this.client = null;
  }

  private queueSignal(
    epoch: number,
    event: OwnerRealtimeEventType,
    signal: OwnerRealtimeSignal,
  ): void {
    if (epoch !== this.sessionEpoch) return;
    this.pendingEvents.add(event);
    this.pendingSignals.push(signal);

    if (this.coalesceTimer !== null) return;
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = null;
      if (epoch !== this.sessionEpoch) {
        this.clearPendingSignals();
        return;
      }
      if (this.pendingEvents.size === 0) return;
      const events = Array.from(this.pendingEvents);
      const signals = this.pendingSignals.slice();
      this.clearPendingSignals();
      this.options.onSignals(events, signals);
    }, this.coalesceMs);
  }

  private scheduleReconnect(epoch: number): void {
    if (epoch !== this.sessionEpoch || !this.active) return;
    if (this.reconnectTimer !== null) return;

    const idx = Math.min(
      this.reconnectAttempt,
      this.backoffDelaysMs.length - 1,
    );
    const baseMs = this.backoffDelaysMs[idx] ?? 30_000;
    const jitterMs = Math.floor(this.random() * 500);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (epoch !== this.sessionEpoch || !this.active) return;
      void this.connect(epoch);
    }, baseMs + jitterMs);
  }

  private scheduleProactiveRenewal(epoch: number, expiresAtIso: string): void {
    if (this.renewTimer !== null) {
      clearTimeout(this.renewTimer);
      this.renewTimer = null;
    }
    const expMs = Date.parse(expiresAtIso);
    if (Number.isNaN(expMs)) {
      this.tokenExpiresAtMs = null;
      return;
    }
    this.tokenExpiresAtMs = expMs;

    const delayMs = Math.max(
      this.minRenewDelayMs,
      expMs - this.now() - this.renewLeadMs,
    );

    this.renewTimer = setTimeout(() => {
      this.renewTimer = null;
      void this.performProactiveRenewal(epoch);
    }, delayMs);
  }

  private async performProactiveRenewal(epoch: number): Promise<void> {
    if (epoch !== this.sessionEpoch || !this.active || !this.client) return;

    try {
      const tokenRes = await this.options.mintRealtimeToken();
      if (epoch !== this.sessionEpoch || !this.active || !this.client) return;

      await this.client.realtime.setAuth(tokenRes.token);
      if (epoch !== this.sessionEpoch || !this.active || !this.client) return;

      this.currentChannelName = tokenRes.channel;
      this.emitStatus({
        status: "subscribed",
        channel: tokenRes.channel,
        expiresAt: tokenRes.expires_at,
        reason: null,
      });
      this.scheduleProactiveRenewal(epoch, tokenRes.expires_at);
    } catch (err) {
      if (epoch !== this.sessionEpoch || !this.active) return;
      const status = getHttpStatus(err);
      if (status === 401) {
        this.stopAndResetSession();
        this.options.onUnauthorized?.();
        return;
      }
      if (status === 503) {
        this.clearTimers();
        this.teardownSocket();
        this.emitStatus({
          status: "disabled_503",
          channel: null,
          expiresAt: null,
          reason: "Realtime disabled on server (503) — polling fallback active",
        });
        return;
      }
      // Transient renewal failure: mark drop and schedule reconnect
      this.hadDropOrError = true;
      this.emitStatus({
        status: "reconnecting",
        channel: this.currentChannelName,
        expiresAt: this.statusSnapshot.expiresAt,
        reason: "Token renewal failed — reconnecting",
      });
      this.scheduleReconnect(epoch);
    }
  }

  private async connect(epoch: number): Promise<void> {
    if (epoch !== this.sessionEpoch || !this.active) return;

    this.emitStatus({
      status: "connecting",
      channel: this.currentChannelName,
      expiresAt: this.statusSnapshot.expiresAt,
      reason: null,
    });

    try {
      const tokenRes = await this.options.mintRealtimeToken();
      if (epoch !== this.sessionEpoch || !this.active) return;

      this.teardownSocket();

      const client = this.createSupabaseClient(
        this.supabaseUrl,
        this.supabaseAnonKey,
      );
      await client.realtime.setAuth(tokenRes.token);
      if (epoch !== this.sessionEpoch || !this.active) return;

      const channel = client.channel(tokenRes.channel, {
        config: { private: true },
      });

      for (const evt of OWNER_REALTIME_EVENTS) {
        channel.on("broadcast", { event: evt }, (msg) => {
          if (epoch !== this.sessionEpoch) return;
          const payload = (msg?.payload ?? {}) as Partial<OwnerRealtimeSignal>;
          const eventType = payload.event ?? evt;
          const normalized: OwnerRealtimeSignal = {
            ...payload,
            event: eventType,
            updated_at: payload.updated_at ?? new Date(this.now()).toISOString(),
          };
          this.queueSignal(epoch, eventType, normalized);
        });
      }

      this.client = client;
      this.channel = channel;
      this.currentChannelName = tokenRes.channel;

      channel.subscribe((status) => {
        if (epoch !== this.sessionEpoch || !this.active) return;

        if (status === "SUBSCRIBED") {
          const isRejoin =
            this.hasCompletedInitialJoin && this.hadDropOrError;
          this.hasCompletedInitialJoin = true;
          this.hadDropOrError = false;
          this.reconnectAttempt = 0;

          this.emitStatus({
            status: "subscribed",
            channel: tokenRes.channel,
            expiresAt: tokenRes.expires_at,
            reason: null,
          });
          this.scheduleProactiveRenewal(epoch, tokenRes.expires_at);
          this.options.onSubscribed?.({
            channel: tokenRes.channel,
            isRejoin,
          });
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          this.hadDropOrError = true;
          this.emitStatus({
            status: "reconnecting",
            channel: tokenRes.channel,
            expiresAt: tokenRes.expires_at,
            reason: `Broadcast ${status.toLowerCase()} — polling fallback active`,
          });
          this.scheduleReconnect(epoch);
        }
      });
    } catch (err) {
      if (epoch !== this.sessionEpoch || !this.active) return;
      const status = getHttpStatus(err);
      if (status === 401) {
        this.stopAndResetSession();
        this.options.onUnauthorized?.();
        return;
      }
      if (status === 503) {
        this.clearTimers();
        this.teardownSocket();
        this.emitStatus({
          status: "disabled_503",
          channel: null,
          expiresAt: null,
          reason: "Realtime disabled (503) — polling fallback active",
        });
        return;
      }

      this.hadDropOrError = true;
      this.emitStatus({
        status: "reconnecting",
        channel: this.currentChannelName,
        expiresAt: this.statusSnapshot.expiresAt,
        reason: "Realtime unavailable — polling fallback active",
      });
      this.scheduleReconnect(epoch);
    }
  }
}
