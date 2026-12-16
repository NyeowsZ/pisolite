import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PcDto, RatePreset } from "@pisolite/shared";
import {
  DEFAULT_DASHBOARD_RATE_PRESETS,
  aggregateDashboardKpis,
  buildHourlySalesSparkline,
  classifyPcStatus,
  computePcStatusCounts,
  computeWallClockRemainingSeconds,
  filterPcsByStatus,
  formatPeso,
  formatRemainingTime,
  getRealtimeBadgeInfo,
  getSessionDisplayLabel,
  getStartOfTodayIso,
  matchesPcStatusFilter,
  resolveRatePresets,
  sortPcsForGrid,
  validateGrantInput,
} from "../pc-dashboard-utils";

function makePc(overrides: Partial<PcDto> = {}): PcDto {
  return {
    id: "pc-1",
    label: "PC-01",
    keypad_number: 1,
    status: "locked",
    is_maintenance: false,
    last_heartbeat_at: "2026-12-13T00:00:00.000Z",
    active_session: null,
    ...overrides,
  };
}

describe("pc-dashboard-utils", () => {
  describe("computeWallClockRemainingSeconds", () => {
    it("subtracts elapsed wall-clock seconds when ticking", () => {
      const syncedAt = 1_700_000_000_000;
      const now = syncedAt + 65_900; // 65.9s elapsed -> 65s floored
      assert.equal(
        computeWallClockRemainingSeconds(3600, syncedAt, now, true),
        3535,
      );
    });

    it("does not drift or go negative after long background suspend", () => {
      const syncedAt = 1_700_000_000_000;
      const now = syncedAt + 7_200_000; // 2 hours elapsed
      assert.equal(
        computeWallClockRemainingSeconds(1800, syncedAt, now, true),
        0,
      );
    });

    it("returns static base remaining seconds when paused / not ticking", () => {
      const syncedAt = 1_700_000_000_000;
      const now = syncedAt + 120_000;
      assert.equal(
        computeWallClockRemainingSeconds(900, syncedAt, now, false),
        900,
      );
    });

    it("handles negative or clock-skewed elapsed time safely", () => {
      const syncedAt = 1_700_000_010_000;
      const now = 1_700_000_000_000;
      assert.equal(
        computeWallClockRemainingSeconds(600, syncedAt, now, true),
        600,
      );
      assert.equal(
        computeWallClockRemainingSeconds(-50, syncedAt, now, true),
        0,
      );
    });
  });

  describe("formatRemainingTime", () => {
    it("formats hours, minutes, and seconds with zero padding", () => {
      assert.equal(formatRemainingTime(0), "00:00:00");
      assert.equal(formatRemainingTime(59), "00:00:59");
      assert.equal(formatRemainingTime(2712), "00:45:12");
      assert.equal(formatRemainingTime(3661), "01:01:01");
      assert.equal(formatRemainingTime(-10), "00:00:00");
    });
  });

  describe("formatPeso", () => {
    it("formats whole and fractional peso values with commas", () => {
      assert.equal(formatPeso(0), "₱0");
      assert.equal(formatPeso(20), "₱20");
      assert.equal(formatPeso(1250), "₱1,250");
      assert.equal(formatPeso(1250.5), "₱1,250.50");
      assert.equal(formatPeso(1000000), "₱1,000,000");
    });
  });

  describe("classifyPcStatus", () => {
    it("maps all 6 PisoLite PC states and low-time warning", () => {
      const inUse = makePc({
        status: "in_use",
        active_session: {
          id: "s1",
          type: "guest",
          status: "active",
          remaining_seconds: 1200,
        },
      });
      assert.deepEqual(classifyPcStatus(inUse, 1200), {
        label: "In Use",
        tone: "success",
        isLowTime: false,
        isOnline: true,
        isActiveSession: true,
      });

      assert.deepEqual(classifyPcStatus(inUse, 45), {
        label: "Low Time",
        tone: "destructive",
        isLowTime: true,
        isOnline: true,
        isActiveSession: true,
      });

      assert.equal(classifyPcStatus(makePc({ status: "paused" })).tone, "warning");
      assert.equal(classifyPcStatus(makePc({ status: "locked" })).tone, "muted");
      assert.equal(
        classifyPcStatus(makePc({ status: "offline_unlocked" })).tone,
        "warning",
      );
      assert.equal(
        classifyPcStatus(makePc({ status: "maintenance" })).tone,
        "info",
      );
      assert.equal(
        classifyPcStatus(makePc({ status: "offline" })).tone,
        "destructive",
      );
    });
  });

  describe("getSessionDisplayLabel", () => {
    it("displays member username, guest session, or idle status", () => {
      assert.equal(
        getSessionDisplayLabel(
          makePc({
            status: "in_use",
            active_session: {
              id: "s1",
              type: "member",
              status: "active",
              remaining_seconds: 600,
              member_username: "juan_gamer",
            },
          }),
        ),
        "Member: juan_gamer",
      );
      assert.equal(
        getSessionDisplayLabel(
          makePc({
            status: "in_use",
            active_session: {
              id: "s2",
              type: "guest",
              status: "active",
              remaining_seconds: 600,
            },
          }),
        ),
        "Guest Session",
      );
      assert.equal(
        getSessionDisplayLabel(makePc({ status: "locked" })),
        "Ready for customer",
      );
      assert.equal(
        getSessionDisplayLabel(makePc({ status: "offline" })),
        "PC Disconnected",
      );
    });
  });

  describe("aggregateDashboardKpis", () => {
    it("aggregates online, active, paused, offline PCs and revenue/pending grants", () => {
      const pcs: PcDto[] = [
        makePc({ id: "1", status: "in_use" }),
        makePc({ id: "2", status: "paused" }),
        makePc({ id: "3", status: "locked" }),
        makePc({ id: "4", status: "maintenance" }),
        makePc({ id: "5", status: "offline" }),
        makePc({ id: "6", status: "offline_unlocked" }),
      ];

      assert.deepEqual(aggregateDashboardKpis(pcs, 1450, 3), {
        totalPcs: 6,
        onlinePcs: 4,
        activeSessions: 2,
        inUsePcs: 1,
        pausedPcs: 1,
        offlinePcs: 2,
        todayRevenuePesos: 1450,
        pendingOfflineGrants: 3,
      });
    });
  });

  describe("getRealtimeBadgeInfo", () => {
    it("maps realtime statuses to Live, Polling, or Offline pills", () => {
      assert.deepEqual(getRealtimeBadgeInfo("subscribed"), {
        label: "Live",
        tone: "success",
      });
      assert.deepEqual(getRealtimeBadgeInfo("reconnecting"), {
        label: "Polling",
        tone: "warning",
      });
      assert.deepEqual(getRealtimeBadgeInfo("disabled_503"), {
        label: "Polling",
        tone: "warning",
      });
      assert.deepEqual(getRealtimeBadgeInfo("idle"), {
        label: "Offline",
        tone: "destructive",
      });
      assert.deepEqual(getRealtimeBadgeInfo("backgrounded"), {
        label: "Offline",
        tone: "destructive",
      });
    });
  });

  describe("validateGrantInput", () => {
    it("accepts valid positive integer minutes and non-negative peso amounts", () => {
      assert.deepEqual(validateGrantInput("60", "20"), {
        ok: true,
        minutes: 60,
        amountPesos: 20,
      });
      assert.deepEqual(validateGrantInput("30", ""), {
        ok: true,
        minutes: 30,
        amountPesos: 0,
      });
    });

    it("rejects invalid minutes or negative amounts", () => {
      assert.equal(validateGrantInput("", "20").ok, false);
      assert.equal(validateGrantInput("0", "20").ok, false);
      assert.equal(validateGrantInput("-10", "20").ok, false);
      assert.equal(validateGrantInput("15.5", "20").ok, false);
      assert.equal(validateGrantInput("2000", "20").ok, false);
      assert.equal(validateGrantInput("30", "-5").ok, false);
    });
  });

  describe("resolveRatePresets & getStartOfTodayIso", () => {
    it("falls back to defaults when shop presets are empty", () => {
      assert.equal(resolveRatePresets([]), DEFAULT_DASHBOARD_RATE_PRESETS);
      const custom: RatePreset[] = [
        { id: "p1", label: "15m", minutes: 15, amount_pesos: 5, version: 1 },
      ];
      assert.equal(resolveRatePresets(custom), custom);
    });

    it("returns a valid ISO timestamp at local midnight", () => {
      const iso = getStartOfTodayIso(new Date(2026, 11, 13, 14, 30, 0));
      const parsed = new Date(iso);
      assert.equal(parsed.getHours(), 0);
      assert.equal(parsed.getMinutes(), 0);
      assert.equal(parsed.getSeconds(), 0);
    });
  });

  describe("PC status filtering & counts", () => {
    const maintenancePc = makePc({
      id: "pc-4",
      status: "locked",
      is_maintenance: true,
    });
    const fleet: PcDto[] = [
      makePc({
        id: "pc-1",
        status: "in_use",
        active_session: {
          id: "s1",
          type: "guest",
          status: "active",
          remaining_seconds: 1200,
        },
      }),
      makePc({ id: "pc-2", status: "locked", is_maintenance: false }),
      makePc({
        id: "pc-3",
        status: "paused",
        active_session: {
          id: "s2",
          type: "guest",
          status: "paused",
          remaining_seconds: 600,
        },
      }),
      maintenancePc,
      makePc({ id: "pc-5", status: "offline" }),
    ];

    it("computes accurate counts for every status filter", () => {
      assert.deepEqual(computePcStatusCounts(fleet), {
        all: 5,
        in_use: 1,
        locked: 1,
        paused: 1,
        maintenance: 1,
        offline: 1,
      });
    });

    it("filters PCs accurately by each status pill", () => {
      assert.equal(filterPcsByStatus(fleet, "all").length, 5);
      assert.deepEqual(
        filterPcsByStatus(fleet, "in_use").map((p) => p.id),
        ["pc-1"],
      );
      assert.deepEqual(
        filterPcsByStatus(fleet, "locked").map((p) => p.id),
        ["pc-2"],
      );
      assert.deepEqual(
        filterPcsByStatus(fleet, "paused").map((p) => p.id),
        ["pc-3"],
      );
      assert.deepEqual(
        filterPcsByStatus(fleet, "maintenance").map((p) => p.id),
        ["pc-4"],
      );
      assert.deepEqual(
        filterPcsByStatus(fleet, "offline").map((p) => p.id),
        ["pc-5"],
      );
    });

    it("excludes maintenance PCs from locked and paused sessions from in_use", () => {
      assert.equal(matchesPcStatusFilter(maintenancePc, "locked"), false);
      assert.equal(matchesPcStatusFilter(maintenancePc, "maintenance"), true);
      const pausedInUse = makePc({
        id: "pc-6",
        status: "in_use",
        active_session: {
          id: "s3",
          type: "member",
          status: "paused",
          remaining_seconds: 300,
        },
      });
      assert.equal(matchesPcStatusFilter(pausedInUse, "in_use"), false);
      assert.equal(matchesPcStatusFilter(pausedInUse, "paused"), true);
    });

    it("sorts PCs by priority (low-time -> active -> paused -> ready -> maintenance -> offline)", () => {
      const lowTimePc = makePc({
        id: "pc-low",
        label: "PC-09",
        keypad_number: 9,
        status: "in_use",
        active_session: {
          id: "s-low",
          type: "guest",
          status: "active",
          remaining_seconds: 45,
        },
      });
      const shuffled = [fleet[4]!, fleet[3]!, fleet[1]!, fleet[2]!, fleet[0]!, lowTimePc];
      const sorted = sortPcsForGrid(shuffled);
      assert.deepEqual(
        sorted.map((p) => p.id),
        ["pc-low", "pc-1", "pc-3", "pc-2", "pc-4", "pc-5"],
      );
    });

    it("builds hourly sales sparkline buckets", () => {
      const now = new Date(2026, 11, 17, 10, 30, 0);
      const buckets = buildHourlySalesSparkline(
        [
          {
            amount_pesos: 20,
            created_at: new Date(2026, 11, 17, 8, 15, 0).toISOString(),
          },
          {
            amount_pesos: 50,
            created_at: new Date(2026, 11, 17, 8, 45, 0).toISOString(),
          },
          {
            amount_pesos: 30,
            created_at: new Date(2026, 11, 17, 10, 5, 0).toISOString(),
          },
        ],
        now,
      );
      assert.equal(buckets.length, 11);
      assert.equal(buckets[8], 70);
      assert.equal(buckets[10], 30);
    });
  });
});
