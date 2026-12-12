import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OwnerRealtimeEventType, OwnerRealtimeSignal } from "@pisolite/shared";
import { ApiError, type RealtimeTokenResponse } from "../api-client";
import { mapRealtimeEventsToDomains, ownerQueryKeys } from "../query-keys";
import {
  RealtimeSignalClient,
  type RealtimeChannelLike,
  type RealtimeStatusSnapshot,
  type SupabaseRealtimeClientLike,
} from "../realtime-client";

interface FakeChannelHarness {
  channelName: string;
  privateFlag: boolean | undefined;
  emitBroadcast: (event: OwnerRealtimeEventType, payload?: Partial<OwnerRealtimeSignal>) => void;
  emitStatus: (status: string) => void;
}

function createFakeSupabaseFactory() {
  const authTokens: string[] = [];
  const removedChannels: RealtimeChannelLike[] = [];
  const channels: FakeChannelHarness[] = [];

  const factory = (_url: string, _anonKey: string): SupabaseRealtimeClientLike => {
    return {
      realtime: {
        setAuth: async (token: string) => {
          authTokens.push(token);
        },
      },
      channel: (name: string, opts?: { config?: { private?: boolean } }) => {
        const listeners = new Map<string, Array<(msg: { payload?: unknown }) => void>>();
        let statusCallback: ((status: string) => void) | null = null;

        const ch: RealtimeChannelLike = {
          on: (_type, filter, cb) => {
            const list = listeners.get(filter.event) ?? [];
            list.push(cb);
            listeners.set(filter.event, list);
            return ch;
          },
          subscribe: (cb) => {
            statusCallback = cb;
            return ch;
          },
        };

        channels.push({
          channelName: name,
          privateFlag: opts?.config?.private,
          emitBroadcast: (event, payload) => {
            const list = listeners.get(event) ?? [];
            for (const cb of list) {
              cb({ payload });
            }
          },
          emitStatus: (status) => {
            statusCallback?.(status);
          },
        });

        return ch;
      },
      removeChannel: async (ch) => {
        removedChannels.push(ch);
      },
    };
  };

  return { factory, authTokens, removedChannels, channels };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("RealtimeSignalClient", () => {
  it("subscribes to private shop channel with realtime.setAuth and coalesces bursts within 300ms", async () => {
    const fake = createFakeSupabaseFactory();
    const batches: OwnerRealtimeEventType[][] = [];
    const subscribedEvents: Array<{ channel: string; isRejoin: boolean }> = [];

    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "owner-jwt",
      mintRealtimeToken: async (): Promise<RealtimeTokenResponse> => ({
        token: "rt-jwt-1",
        channel: "shop:shop-123",
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      }),
      onSignals: (events) => {
        batches.push(events);
      },
      onSubscribed: (evt) => {
        subscribedEvents.push(evt);
      },
      createSupabaseClient: fake.factory,
      coalesceMs: 30,
    });

    client.start();
    await flushMicrotasks();

    assert.equal(fake.authTokens[0], "rt-jwt-1");
    assert.equal(fake.channels.length, 1);
    assert.equal(fake.channels[0]?.channelName, "shop:shop-123");
    assert.equal(fake.channels[0]?.privateFlag, true);

    fake.channels[0]?.emitStatus("SUBSCRIBED");
    assert.equal(client.getStatus().status, "subscribed");
    assert.deepEqual(subscribedEvents, [{ channel: "shop:shop-123", isRejoin: false }]);

    // Emit rapid burst of duplicate and distinct events
    fake.channels[0]?.emitBroadcast("pc_updated", { event: "pc_updated", pc_id: "pc-1" });
    fake.channels[0]?.emitBroadcast("pc_updated", { event: "pc_updated", pc_id: "pc-2" });
    fake.channels[0]?.emitBroadcast("sales_updated", { event: "sales_updated" });

    assert.equal(batches.length, 0, "Should not flush before coalesce window");
    await sleep(50);

    assert.equal(batches.length, 1, "Should flush exactly once for the burst");
    assert.deepEqual(batches[0]?.slice().sort(), ["pc_updated", "sales_updated"]);

    client.stopAndResetSession();
    assert.equal(fake.removedChannels.length, 1);
    assert.equal(client.getStatus().status, "idle");
  });

  it("enforces sessionEpoch isolation against stale async token mints, broadcasts, and status callbacks", async () => {
    const fake = createFakeSupabaseFactory();
    const batches: OwnerRealtimeEventType[][] = [];

    let resolveFirstMint!: (val: RealtimeTokenResponse) => void;
    const firstMintPromise = new Promise<RealtimeTokenResponse>((resolve) => {
      resolveFirstMint = resolve;
    });

    let mintCount = 0;
    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "owner-jwt",
      mintRealtimeToken: () => {
        mintCount += 1;
        if (mintCount === 1) return firstMintPromise;
        return Promise.resolve({
          token: "rt-jwt-2",
          channel: "shop:shop-new",
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        });
      },
      onSignals: (events) => batches.push(events),
      createSupabaseClient: fake.factory,
      coalesceMs: 20,
    });

    client.start();
    const epoch1 = client.getSessionEpoch();

    // Background before first mint resolves
    client.handleBackground();
    assert.ok(client.getSessionEpoch() > epoch1);
    assert.equal(client.getStatus().status, "backgrounded");

    // Now resolve stale mint from epoch1 — must be completely ignored
    resolveFirstMint({
      token: "rt-jwt-stale",
      channel: "shop:shop-stale",
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    await flushMicrotasks();
    assert.equal(fake.channels.length, 0, "Stale mint must not create a channel");

    // Foreground resume starts a fresh epoch
    client.handleForegroundResume();
    await flushMicrotasks();
    assert.equal(fake.channels.length, 1);
    assert.equal(fake.channels[0]?.channelName, "shop:shop-new");
    fake.channels[0]?.emitStatus("SUBSCRIBED");

    // Queue a signal then immediately stopAndResetSession — queued signal must not fire
    fake.channels[0]?.emitBroadcast("pc_updated", { event: "pc_updated" });
    client.stopAndResetSession();

    // Late broadcast on torn-down channel must also be ignored
    fake.channels[0]?.emitBroadcast("shop_updated", { event: "shop_updated" });
    fake.channels[0]?.emitStatus("CHANNEL_ERROR");

    await sleep(40);
    assert.equal(batches.length, 0);
    assert.equal(client.getStatus().status, "idle");
  });

  it("degrades gracefully to disabled_503 on 503 SERVICE_UNAVAILABLE without reconnect loops and re-probes on foreground resume", async () => {
    const fake = createFakeSupabaseFactory();
    const statuses: RealtimeStatusSnapshot[] = [];
    let shouldReturn503 = true;
    let mintCalls = 0;

    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "owner-jwt",
      mintRealtimeToken: async () => {
        mintCalls += 1;
        if (shouldReturn503) {
          throw new ApiError({
            status: 503,
            code: "SERVICE_UNAVAILABLE",
            message: "Realtime disabled",
          });
        }
        return {
          token: "rt-jwt-recovered",
          channel: "shop:shop-1",
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        };
      },
      onSignals: () => {},
      onStatusChange: (s) => statuses.push(s),
      createSupabaseClient: fake.factory,
      backoffDelaysMs: [15],
    });

    client.start();
    await flushMicrotasks();

    assert.equal(client.getStatus().status, "disabled_503");
    assert.equal(mintCalls, 1);

    // Wait longer than backoff — must NOT retry while disabled_503
    await sleep(40);
    assert.equal(mintCalls, 1);

    // Server re-enables realtime; foreground resume re-probes and connects
    shouldReturn503 = false;
    client.handleForegroundResume();
    await flushMicrotasks();

    assert.equal(mintCalls, 2);
    assert.equal(fake.channels.length, 1);
    fake.channels[0]?.emitStatus("SUBSCRIBED");
    assert.equal(client.getStatus().status, "subscribed");

    client.stopAndResetSession();
  });

  it("routes 401 unauthorized to stopAndResetSession + onUnauthorized", async () => {
    const fake = createFakeSupabaseFactory();
    let unauthorizedCalls = 0;

    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "expired-jwt",
      mintRealtimeToken: async () => {
        throw new ApiError({
          status: 401,
          code: "UNAUTHORIZED",
          message: "Invalid token",
        });
      },
      onUnauthorized: () => {
        unauthorizedCalls += 1;
      },
      onSignals: () => {},
      createSupabaseClient: fake.factory,
    });

    client.start();
    await flushMicrotasks();

    assert.equal(unauthorizedCalls, 1);
    assert.equal(client.getStatus().status, "idle");
  });

  it("proactively renews short-lived custom JWT in-place via realtime.setAuth before expiry", async () => {
    const fake = createFakeSupabaseFactory();
    let mintCalls = 0;

    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "owner-jwt",
      mintRealtimeToken: async () => {
        mintCalls += 1;
        return {
          token: `rt-jwt-${mintCalls}`,
          channel: "shop:shop-1",
          expires_at: new Date(Date.now() + 100).toISOString(),
        };
      },
      onSignals: () => {},
      createSupabaseClient: fake.factory,
      renewLeadMs: 80,
      minRenewDelayMs: 20,
    });

    client.start();
    await flushMicrotasks();
    fake.channels[0]?.emitStatus("SUBSCRIBED");
    assert.deepEqual(fake.authTokens, ["rt-jwt-1"]);

    await sleep(45);
    assert.ok(mintCalls >= 2, "Should proactively mint a fresh token");
    assert.equal(fake.authTokens[1], "rt-jwt-2");
    assert.equal(fake.channels.length, 1, "Should renew in-place without recreating channel");

    client.stopAndResetSession();
  });

  it("applies exponential backoff with jitter on CHANNEL_ERROR and sets isRejoin on reconnect", async () => {
    const fake = createFakeSupabaseFactory();
    const subscribedEvents: Array<{ channel: string; isRejoin: boolean }> = [];

    const client = new RealtimeSignalClient({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
      getAuthToken: () => "owner-jwt",
      mintRealtimeToken: async () => ({
        token: "rt-jwt",
        channel: "shop:shop-1",
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      }),
      onSignals: () => {},
      onSubscribed: (evt) => subscribedEvents.push(evt),
      createSupabaseClient: fake.factory,
      backoffDelaysMs: [20, 40],
      random: () => 0, // 0ms jitter for deterministic test
    });

    client.start();
    await flushMicrotasks();
    fake.channels[0]?.emitStatus("SUBSCRIBED");
    assert.deepEqual(subscribedEvents, [{ channel: "shop:shop-1", isRejoin: false }]);

    // Simulate channel drop
    fake.channels[0]?.emitStatus("CHANNEL_ERROR");
    assert.equal(client.getStatus().status, "reconnecting");

    await sleep(35);
    assert.equal(fake.channels.length, 2, "Should reconnect after backoff");
    fake.channels[1]?.emitStatus("SUBSCRIBED");
    assert.deepEqual(subscribedEvents, [
      { channel: "shop:shop-1", isRejoin: false },
      { channel: "shop:shop-1", isRejoin: true },
    ]);

    client.stopAndResetSession();
  });

  it("maps realtime events to centralized owner query keys cleanly", () => {
    assert.deepEqual(ownerQueryKeys.shop(), ["owner", "shop"]);
    assert.deepEqual(ownerQueryKeys.pcs(), ["owner", "pcs"]);
    assert.deepEqual(ownerQueryKeys.accounts(), ["owner", "accounts"]);
    assert.deepEqual(ownerQueryKeys.sales(), ["owner", "sales"]);
    assert.deepEqual(ownerQueryKeys.timeLogs(), ["owner", "time-logs"]);
    assert.deepEqual(ownerQueryKeys.offlineSecrets(), ["owner", "offline-secrets"]);

    assert.deepEqual(
      mapRealtimeEventsToDomains(["pc_updated", "sales_updated", "pc_updated"]).sort(),
      ["pcs", "sales", "time-logs"],
    );
    assert.deepEqual(mapRealtimeEventsToDomains(["account_updated"]), ["accounts"]);
    assert.deepEqual(mapRealtimeEventsToDomains(["shop_updated"]), ["shop"]);
  });
});
