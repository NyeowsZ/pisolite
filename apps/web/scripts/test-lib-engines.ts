import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";

process.env.USE_PGLITE = "true";
process.env.REALTIME_ENABLED = "false";

import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "../db/index";
import { runMigrations } from "../db/migrate";
import {
  customerAccounts,
  pcCommands,
  pcSignals,
  pcs,
  salesLedger,
  shops,
  timeLogs,
} from "../db/schema";
import {
  assertAccountNotBanned,
  checkMemberConcurrency,
  verifyMember,
} from "../lib/account-guard";
import { hashPassword } from "../lib/crypto";
import { AppError } from "../lib/http";
import { recordSale } from "../lib/ledger";
import {
  assertNotRateLimited,
  clearRateLimit,
  recordRateLimitFailure,
} from "../lib/rate-limit";
import {
  clearBrownoutSession,
  grantGuestTime,
  pauseOrResumeSession,
  setMaintenance,
  settleExpiredSessions,
  transferGuestSession,
} from "../lib/session-engine";
import { enforceSlotCap } from "../lib/slot-cap";

describe("backend lib engines on PGlite", () => {
  let shopId = "";
  let pc1Id = "";
  let pc2Id = "";

  before(async () => {
    await runMigrations();

    const [shop] = await db
      .insert(shops)
      .values({ name: "Engine Test Shop", maxActivePcs: 1 })
      .returning();
    shopId = shop!.id;

    const [p1] = await db
      .insert(pcs)
      .values({
        shopId,
        label: "PC-01",
        deviceSecretHash: "engine-hash-1",
        offlineOtpSecretEnc: "engine-enc-1",
      })
      .returning();
    const [p2] = await db
      .insert(pcs)
      .values({
        shopId,
        label: "PC-02",
        deviceSecretHash: "engine-hash-2",
        offlineOtpSecretEnc: "engine-enc-2",
      })
      .returning();
    pc1Id = p1!.id;
    pc2Id = p2!.id;

    await db.insert(pcSignals).values([{ pcId: pc1Id }, { pcId: pc2Id }]);
  });

  after(async () => {
    if (shopId) {
      await db.delete(shops).where(eq(shops.id, shopId));
    }
    await clearRateLimit("test_rl:unit");
  });

  it("rate-limit blocks after maxAttempts and clears cleanly", async () => {
    const key = "test_rl:unit";
    await clearRateLimit(key);
    await assertNotRateLimited(key);

    await recordRateLimitFailure(key, { maxAttempts: 2, windowSec: 60, blockSec: 60 });
    await assertNotRateLimited(key);

    await recordRateLimitFailure(key, { maxAttempts: 2, windowSec: 60, blockSec: 60 });
    await assert.rejects(
      () => assertNotRateLimited(key),
      (err: unknown) =>
        err instanceof AppError && err.code === API_ERROR_CODES.RATE_LIMITED,
    );

    await clearRateLimit(key);
    await assertNotRateLimited(key);
  });

  it("slotCap enforces max_active_pcs = 1 and releases zombie slots after 90s", async () => {
    const t0 = new Date("2026-12-13T01:00:00.000Z");
    const res1 = await enforceSlotCap(shopId, pc1Id, t0);
    assert.equal(res1.activeCount, 1);

    // PC-02 blocked while PC-01 heartbeat is fresh
    await assert.rejects(
      () => enforceSlotCap(shopId, pc2Id, new Date(t0.getTime() + 30_000)),
      (err: unknown) =>
        err instanceof AppError && err.code === API_ERROR_CODES.SLOT_CAP_REACHED,
    );

    // After 91s, PC-01 is a zombie -> PC-02 is admitted
    const res2 = await enforceSlotCap(
      shopId,
      pc2Id,
      new Date(t0.getTime() + 91_000),
    );
    assert.equal(res2.activeCount, 1);
  });

  it("ledger.recordSale skips ₱0 promo grants and deduplicates idempotency_key", async () => {
    const free = await recordSale({
      shopId,
      amountPesos: 0,
      minutesGranted: 15,
      source: "manual_cash",
      targetType: "guest_session",
      pcId: pc1Id,
    });
    assert.equal(free.inserted, false);

    const first = await recordSale({
      shopId,
      amountPesos: 20,
      minutesGranted: 60,
      source: "offline_code",
      targetType: "guest_session",
      pcId: pc1Id,
      idempotencyKey: "idem-sale-1",
    });
    assert.equal(first.inserted, true);

    const dup = await recordSale({
      shopId,
      amountPesos: 20,
      minutesGranted: 60,
      source: "offline_code",
      targetType: "guest_session",
      pcId: pc1Id,
      idempotencyKey: "idem-sale-1",
    });
    assert.equal(dup.inserted, false);
  });

  it("sessionEngine handles guest grant, pause/resume, transfer, maintenance auto-kick, and expiry", async () => {
    const t0 = new Date("2026-12-13T02:00:00.000Z");
    const granted = await grantGuestTime({
      shopId,
      pcId: pc1Id,
      minutes: 30,
      amountPesos: 10,
      idempotencyKey: "grant-1",
      now: t0,
    });
    assert.equal(granted.status, "active");
    assert.equal(granted.remaining_seconds, 1800);

    // Pause after 5 minutes
    const t5 = new Date(t0.getTime() + 5 * 60_000);
    const paused = await pauseOrResumeSession({
      shopId,
      pcId: pc1Id,
      paused: true,
      now: t5,
    });
    assert.equal(paused.status, "paused");
    assert.equal(paused.remaining_seconds, 1500);

    // Idempotent pause
    const pausedAgain = await pauseOrResumeSession({
      shopId,
      pcId: pc1Id,
      paused: true,
      now: new Date(t5.getTime() + 10_000),
    });
    assert.equal(pausedAgain.changed, false);

    // Transfer paused session PC-01 -> PC-02
    const transferred = await transferGuestSession({
      shopId,
      fromPcId: pc1Id,
      toPcId: pc2Id,
      now: new Date(t5.getTime() + 20_000),
    });
    assert.equal(transferred.remaining_seconds, 1500);

    // Resume on PC-02
    const tResume = new Date(t5.getTime() + 30_000);
    const resumed = await pauseOrResumeSession({
      shopId,
      pcId: pc2Id,
      paused: false,
      now: tResume,
    });
    assert.equal(resumed.status, "active");

    // Enabling maintenance on PC-02 auto-kicks active session
    const tMaintOn = new Date(tResume.getTime() + 60_000);
    const maintOn = await setMaintenance({
      shopId,
      pcId: pc2Id,
      enabled: true,
      now: tMaintOn,
    });
    assert.equal(maintOn.changed, true);

    // Granting guest time while in maintenance fails with 409 INVALID_STATE
    await assert.rejects(
      () =>
        grantGuestTime({
          shopId,
          pcId: pc2Id,
          minutes: 15,
          amountPesos: 5,
          now: tMaintOn,
        }),
      (err: unknown) =>
        err instanceof AppError && err.code === API_ERROR_CODES.INVALID_STATE,
    );

    // Disabling maintenance logs maintenance time_logs
    const tMaintOff = new Date(tMaintOn.getTime() + 120_000);
    await setMaintenance({
      shopId,
      pcId: pc2Id,
      enabled: false,
      now: tMaintOff,
    });

    const logs = await db
      .select()
      .from(timeLogs)
      .where(eq(timeLogs.shopId, shopId));
    assert.ok(logs.some((l) => l.sessionType === "maintenance" && l.secondsConsumed === 120));

    // Grant short session on PC-01 and verify lazy settleExpiredSessions + clearBrownoutSession
    await grantGuestTime({
      shopId,
      pcId: pc1Id,
      minutes: 1,
      amountPesos: 0,
      now: tMaintOff,
    });
    const settled = await settleExpiredSessions(shopId, {
      pcId: pc1Id,
      now: new Date(tMaintOff.getTime() + 61_000),
    });
    assert.equal(settled, 1);

    // Brownout expires pending commands
    await db.insert(pcCommands).values({
      pcId: pc1Id,
      action: "restart",
      status: "pending",
    });
    await clearBrownoutSession(shopId, pc1Id, new Date(tMaintOff.getTime() + 70_000));
    const cmds = await db
      .select()
      .from(pcCommands)
      .where(eq(pcCommands.pcId, pc1Id));
    assert.ok(cmds.every((c) => c.status === "expired"));

    // Verify sales_ledger had our paid grants
    const sales = await db
      .select()
      .from(salesLedger)
      .where(eq(salesLedger.shopId, shopId));
    assert.ok(sales.length >= 2);
  });

  it("accountGuard verifies member credentials, ban status, and concurrency", async () => {
    const pinHash = await hashPassword("4321");
    const [acct] = await db
      .insert(customerAccounts)
      .values({
        shopId,
        username: "RegularUser",
        pinHash,
        balanceSeconds: 900,
        status: "banned",
        banReason: "Unpaid balance",
      })
      .returning();

    const verified = await verifyMember(shopId, "regularuser", "4321");
    assert.equal(verified?.id, acct!.id);
    assert.equal(await verifyMember(shopId, "regularuser", "0000"), null);

    assert.throws(
      () => assertAccountNotBanned(acct!),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === API_ERROR_CODES.ACCOUNT_BANNED &&
        err.meta?.balance_seconds === 900,
    );

    const conc = await checkMemberConcurrency(acct!.id, pc1Id);
    assert.equal(conc.conflict, false);
  });
});
