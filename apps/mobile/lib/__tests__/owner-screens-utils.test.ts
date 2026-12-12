import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type {
  CustomerAccountDto,
  RatePreset,
  SalesEntryDto,
  UsageEntryDto,
} from "@pisolite/shared";
import {
  aggregateSalesSummary,
  aggregateUsageSummary,
  balanceSecondsToMinutes,
  buildOfflineGrantSyncPayload,
  filterCustomerAccounts,
  filterSalesEntries,
  formatBalanceMinutes,
  formatDurationHours,
  formatSalesSourceLabel,
  formatSalesTargetLabel,
  getSalesDateRange,
  reconcileOfflineGrantSyncResult,
  validateNewAccountInput,
  validateShopSettingsInput,
  validateTopupInput,
} from "../owner-screens-utils";
import type { OfflineGrantEntry } from "../offline-store";

describe("owner-screens-utils: customer accounts", () => {
  const sampleAccounts: CustomerAccountDto[] = [
    {
      id: "acc-1",
      username: "zoe_gamer",
      balance_seconds: 5400,
      status: "active",
      ban_reason: null,
      active_pc_label: "PC-03",
    },
    {
      id: "acc-2",
      username: "alex_pro",
      balance_seconds: 1800,
      status: "banned",
      ban_reason: "Unpaid balance",
      active_pc_label: null,
    },
    {
      id: "acc-3",
      username: "ben_casual",
      balance_seconds: 0,
      status: "active",
      ban_reason: null,
      active_pc_label: null,
    },
  ];

  it("formats balance seconds into human-readable minutes/hours", () => {
    assert.equal(balanceSecondsToMinutes(5400), 90);
    assert.equal(balanceSecondsToMinutes(-10), 0);
    assert.equal(formatBalanceMinutes(5400), "1h 30m");
    assert.equal(formatBalanceMinutes(3600), "1h 0m");
    assert.equal(formatBalanceMinutes(1800), "30m");
    assert.equal(formatBalanceMinutes(0), "0m");
  });

  it("filters by query and status and sorts active before banned alphabetically", () => {
    const all = filterCustomerAccounts(sampleAccounts, "", "all");
    assert.deepEqual(
      all.map((a) => a.username),
      ["ben_casual", "zoe_gamer", "alex_pro"],
    );

    const activeOnly = filterCustomerAccounts(sampleAccounts, "", "active");
    assert.deepEqual(
      activeOnly.map((a) => a.username),
      ["ben_casual", "zoe_gamer"],
    );

    const bannedOnly = filterCustomerAccounts(sampleAccounts, "", "banned");
    assert.deepEqual(
      bannedOnly.map((a) => a.username),
      ["alex_pro"],
    );

    const byPc = filterCustomerAccounts(sampleAccounts, "pc-03", "all");
    assert.deepEqual(
      byPc.map((a) => a.id),
      ["acc-1"],
    );
  });

  it("validates new account inputs including optional initial top-up", () => {
    assert.equal(
      validateNewAccountInput({ username: "ab", pin: "1234" }).valid,
      false,
    );
    assert.equal(
      validateNewAccountInput({ username: "bad user!", pin: "1234" }).valid,
      false,
    );
    assert.equal(
      validateNewAccountInput({ username: "player1", pin: "12" }).valid,
      false,
    );
    assert.equal(
      validateNewAccountInput({
        username: "player1",
        pin: "1234",
        initialMinutesText: "-10",
        amountPesosText: "20",
      }).valid,
      false,
    );

    const okNoInitial = validateNewAccountInput({
      username: "  player_01 ",
      pin: "123456",
    });
    assert.equal(okNoInitial.valid, true);
    assert.equal(okNoInitial.username, "player_01");
    assert.equal(okNoInitial.initial_minutes, undefined);

    const okWithInitial = validateNewAccountInput({
      username: "player_02",
      pin: "4321",
      initialMinutesText: "60",
      amountPesosText: "20",
    });
    assert.equal(okWithInitial.valid, true);
    assert.equal(okWithInitial.initial_minutes, 60);
    assert.equal(okWithInitial.amount_pesos, 20);
  });

  it("validates top-up inputs", () => {
    assert.equal(validateTopupInput("0", "20").valid, false);
    assert.equal(validateTopupInput("30.5", "10").valid, false);
    assert.equal(validateTopupInput("60", "-5").valid, false);

    const ok = validateTopupInput("60", "20");
    assert.equal(ok.valid, true);
    assert.equal(ok.minutes, 60);
    assert.equal(ok.amount_pesos, 20);
  });
});

describe("owner-screens-utils: sales & usage", () => {
  const sampleSales: SalesEntryDto[] = [
    {
      id: "s1",
      pc_id: "pc-1",
      customer_account_id: null,
      source: "remote_owner",
      target_type: "guest_session",
      amount_pesos: 20,
      minutes_granted: 60,
      preset_snapshot: null,
      created_at: "2026-12-12T10:00:00.000Z",
    },
    {
      id: "s2",
      pc_id: null,
      customer_account_id: "acc-1",
      source: "manual_cash",
      target_type: "account_topup",
      amount_pesos: 50,
      minutes_granted: 180,
      preset_snapshot: null,
      created_at: "2026-12-12T12:00:00.000Z",
    },
    {
      id: "s3",
      pc_id: "pc-2",
      customer_account_id: null,
      source: "offline_code",
      target_type: "guest_session",
      amount_pesos: 15,
      minutes_granted: 45,
      preset_snapshot: null,
      created_at: "2026-12-12T11:00:00.000Z",
    },
  ];

  it("aggregates sales totals and source breakdown", () => {
    const summary = aggregateSalesSummary(sampleSales);
    assert.equal(summary.totalPesos, 85);
    assert.equal(summary.totalMinutes, 285);
    assert.equal(summary.totalHours, 4.8);
    assert.equal(summary.transactionCount, 3);
    assert.deepEqual(summary.bySource, {
      remote_owner: 20,
      manual_cash: 50,
      offline_code: 15,
    });
  });

  it("filters sales entries by source and sorts newest first", () => {
    const all = filterSalesEntries(sampleSales, "all");
    assert.deepEqual(
      all.map((e) => e.id),
      ["s2", "s3", "s1"],
    );

    const offlineOnly = filterSalesEntries(sampleSales, "offline_code");
    assert.deepEqual(
      offlineOnly.map((e) => e.id),
      ["s3"],
    );
  });

  it("computes date ranges for today, 7d, and 30d", () => {
    const ref = new Date("2026-12-13T14:30:00.000Z").getTime();
    const today = new Date(getSalesDateRange("today", ref).from).getTime();
    const d7 = new Date(getSalesDateRange("7d", ref).from).getTime();
    const d30 = new Date(getSalesDateRange("30d", ref).from).getTime();

    assert.ok(today > d7);
    assert.ok(d7 > d30);
    assert.equal(Math.round((today - d7) / 86_400_000), 6);
    assert.equal(Math.round((today - d30) / 86_400_000), 29);
  });

  it("formats labels, duration hours, and aggregates usage", () => {
    assert.equal(formatSalesSourceLabel("offline_code"), "Offline Code");
    assert.equal(formatSalesTargetLabel("account_topup"), "Account Top-Up");
    assert.equal(formatDurationHours(90), "1.5h");
    assert.equal(formatDurationHours(0), "0.0h");

    const usage: UsageEntryDto[] = [
      {
        id: "u1",
        pc_id: "pc-1",
        session_id: "sess-1",
        customer_account_id: null,
        session_type: "guest",
        started_at: "2026-12-12T10:00:00.000Z",
        ended_at: "2026-12-12T11:00:00.000Z",
        seconds_consumed: 3600,
      },
      {
        id: "u2",
        pc_id: "pc-2",
        session_id: "sess-2",
        customer_account_id: "acc-1",
        session_type: "member",
        started_at: "2026-12-12T11:00:00.000Z",
        ended_at: "2026-12-12T11:30:00.000Z",
        seconds_consumed: 1800,
      },
    ];
    const usageSummary = aggregateUsageSummary(usage);
    assert.equal(usageSummary.totalSeconds, 5400);
    assert.equal(usageSummary.totalMinutes, 90);
    assert.equal(usageSummary.totalHours, 1.5);
    assert.equal(usageSummary.sessionCount, 2);
  });
});

describe("owner-screens-utils: offline grant sync reconciliation", () => {
  const queueEntries: OfflineGrantEntry[] = [
    {
      idempotency_key: "k-1",
      pc_id: "pc-1",
      amount_pesos: 20,
      minutes_granted: 60,
      granted_at: "2026-12-13T01:00:00.000Z",
      synced: false,
    },
    {
      idempotency_key: "k-1",
      pc_id: "pc-1",
      amount_pesos: 20,
      minutes_granted: 60,
      granted_at: "2026-12-13T01:00:00.000Z",
      synced: false,
    },
    {
      idempotency_key: "k-2",
      pc_id: "pc-2",
      amount_pesos: 10,
      minutes_granted: 30,
      granted_at: "2026-12-13T02:00:00.000Z",
      synced: true,
    },
  ];

  it("builds deduplicated unsynced payload", () => {
    const payload = buildOfflineGrantSyncPayload(queueEntries);
    assert.equal(payload.length, 1);
    assert.equal(payload[0]?.idempotency_key, "k-1");
  });

  it("reconciles server sync response into keys and user message", () => {
    const payload = buildOfflineGrantSyncPayload(queueEntries);
    const res1 = reconcileOfflineGrantSyncResult(payload, {
      synced: 1,
      skipped: 0,
    });
    assert.deepEqual(res1.syncedKeys, ["k-1"]);
    assert.equal(res1.syncedCount, 1);
    assert.match(res1.summaryMessage, /Synced 1 offline grant/);

    const res2 = reconcileOfflineGrantSyncResult(payload, {
      synced: 0,
      skipped: 1,
    });
    assert.equal(res2.skippedCount, 1);
    assert.match(res2.summaryMessage, /already synced/);
  });
});

describe("owner-screens-utils: shop settings validation", () => {
  const presets: RatePreset[] = [
    { id: "p1", label: "1 Hour", minutes: 60, amount_pesos: 20, version: 1 },
  ];

  it("rejects invalid shop name, grace period, low-time alert, or empty presets", () => {
    assert.equal(
      validateShopSettingsInput({
        name: "A",
        graceMinutesText: "5",
        lowTimeAlertMinutesText: "5",
        ratePresets: presets,
      }).valid,
      false,
    );
    assert.equal(
      validateShopSettingsInput({
        name: "PisoNet Hub",
        graceMinutesText: "0",
        lowTimeAlertMinutesText: "5",
        ratePresets: presets,
      }).valid,
      false,
    );
    assert.equal(
      validateShopSettingsInput({
        name: "PisoNet Hub",
        graceMinutesText: "5",
        lowTimeAlertMinutesText: "5",
        ratePresets: [],
      }).valid,
      false,
    );
  });

  it("accepts and normalizes valid shop settings", () => {
    const res = validateShopSettingsInput({
      name: "  Cyber Cafe 24/7  ",
      graceMinutesText: "5",
      lowTimeAlertMinutesText: "3",
      ratePresets: [
        { id: "p1", label: " 1 Hour ", minutes: 60, amount_pesos: 20, version: 2 },
      ],
    });
    assert.equal(res.valid, true);
    assert.equal(res.name, "Cyber Cafe 24/7");
    assert.equal(res.grace_minutes, 5);
    assert.equal(res.low_time_alert_minutes, 3);
    assert.equal(res.rate_presets[0]?.label, "1 Hour");
  });
});
