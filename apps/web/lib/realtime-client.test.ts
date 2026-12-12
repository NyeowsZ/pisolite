import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PcDto } from "@pisolite/shared";
import {
  detectBoundaryRefetches,
  HEARTBEAT_ZOMBIE_THRESHOLD_MS,
  mapRealtimeEventsToDomains,
  MutationSafetyFallback,
  type OwnerQueryDomain,
} from "./realtime-client";

describe("realtime-client helpers", () => {
  it("maps thin broadcast events strictly to their affected HTTPS API domains", () => {
    assert.deepEqual(
      mapRealtimeEventsToDomains(["pc_updated"]).sort(),
      ["pcs", "usage"],
    );
    assert.deepEqual(mapRealtimeEventsToDomains(["account_updated"]), [
      "accounts",
    ]);
    assert.deepEqual(mapRealtimeEventsToDomains(["shop_updated"]), ["shop"]);
    assert.deepEqual(mapRealtimeEventsToDomains(["sales_updated"]), ["sales"]);
    assert.deepEqual(
      mapRealtimeEventsToDomains([
        "pc_updated",
        "sales_updated",
        "pc_updated",
      ]).sort(),
      ["pcs", "sales", "usage"],
    );
  });

  it("cancels MutationSafetyFallback timers when matching WS events arrive", async () => {
    const fallback = new MutationSafetyFallback();
    const fired: OwnerQueryDomain[] = [];

    fallback.arm(
      ["pcs", "sales"],
      (domain) => {
        fired.push(domain);
      },
      60,
    );
    assert.equal(fallback.pendingCount(), 2);

    // WS pc_updated arrives -> cancels "pcs", leaving only "sales"
    fallback.acknowledgeEvents(["pc_updated"]);
    assert.equal(fallback.pendingCount(), 1);

    await new Promise((r) => setTimeout(r, 90));
    assert.deepEqual(fired, ["sales"]);
    assert.equal(fallback.pendingCount(), 0);
  });

  it("clears all pending timers cleanly on MutationSafetyFallback.clear()", async () => {
    const fallback = new MutationSafetyFallback();
    const fired: OwnerQueryDomain[] = [];

    fallback.arm(
      ["shop", "accounts"],
      (domain) => {
        fired.push(domain);
      },
      40,
    );
    fallback.clear();
    assert.equal(fallback.pendingCount(), 0);

    await new Promise((r) => setTimeout(r, 70));
    assert.deepEqual(fired, []);
  });

  it("detects silent >95s heartbeat zombies and 0s active session expiries with cooldown debouncing", () => {
    const nowMs = Date.UTC(2026, 6, 1, 12, 0, 0);
    const cooldowns = new Map<string, number>();

    const pcs: PcDto[] = [
      {
        id: "pc-zombie",
        label: "PC-01",
        keypad_number: 1,
        status: "locked",
        is_maintenance: false,
        last_heartbeat_at: new Date(
          nowMs - HEARTBEAT_ZOMBIE_THRESHOLD_MS - 1000,
        ).toISOString(),
        active_session: null,
      },
      {
        id: "pc-already-offline",
        label: "PC-02",
        keypad_number: 2,
        status: "offline",
        is_maintenance: false,
        last_heartbeat_at: new Date(nowMs - 300_000).toISOString(),
        active_session: null,
      },
      {
        id: "pc-expiring",
        label: "PC-03",
        keypad_number: 3,
        status: "in_use",
        is_maintenance: false,
        last_heartbeat_at: new Date(nowMs - 5_000).toISOString(),
        active_session: {
          id: "sess-1",
          type: "guest",
          status: "active",
          remaining_seconds: 0,
        },
      },
      {
        id: "pc-paused-zero",
        label: "PC-04",
        keypad_number: 4,
        status: "paused",
        is_maintenance: false,
        last_heartbeat_at: new Date(nowMs - 5_000).toISOString(),
        active_session: {
          id: "sess-2",
          type: "guest",
          status: "paused",
          remaining_seconds: 0,
        },
      },
    ];

    const first = detectBoundaryRefetches({
      pcs,
      getLiveRemaining: (pc) => pc.active_session?.remaining_seconds ?? 0,
      nowMs,
      cooldowns,
    });
    assert.deepEqual(first.staleHeartbeatPcIds, ["pc-zombie"]);
    assert.deepEqual(first.expiredSessionPcIds, ["pc-expiring"]);

    // 2 seconds later: both are debounced by cooldowns
    const second = detectBoundaryRefetches({
      pcs,
      getLiveRemaining: (pc) => pc.active_session?.remaining_seconds ?? 0,
      nowMs: nowMs + 2_000,
      cooldowns,
    });
    assert.deepEqual(second.staleHeartbeatPcIds, []);
    assert.deepEqual(second.expiredSessionPcIds, []);

    // 31 seconds later: both cooldowns elapsed and can re-trigger if server still hasn't settled
    const third = detectBoundaryRefetches({
      pcs,
      getLiveRemaining: (pc) => pc.active_session?.remaining_seconds ?? 0,
      nowMs: nowMs + 31_000,
      cooldowns,
    });
    assert.deepEqual(third.staleHeartbeatPcIds, ["pc-zombie"]);
    assert.deepEqual(third.expiredSessionPcIds, ["pc-expiring"]);
  });
});
