import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";

// Force local embedded PGlite before importing db modules
process.env.USE_PGLITE = "true";

import { db } from "../db/index";
import { runMigrations } from "../db/migrate";
import { runSeed } from "../db/seed";
import {
  customerAccounts,
  pcs,
  salesLedger,
  sessions,
  shops,
} from "../db/schema";
import { isUniqueViolation } from "../lib/db-errors";

describe("PGlite schema, migrations, seed, and unique constraints", () => {
  let testShopId = "";

  before(async () => {
    await runMigrations();
    // Idempotency check: running migrations twice must succeed
    await runMigrations();

    const [created] = await db
      .insert(shops)
      .values({ name: "Test Constraint Shop" })
      .returning();
    testShopId = created!.id;
  });

  after(async () => {
    if (testShopId) {
      await db.delete(shops).where(eq(shops.id, testShopId));
    }
  });

  it("runSeed is idempotent and returns the same shop on repeated calls", async () => {
    const first = await runSeed();
    const second = await runSeed();
    assert.equal(first.id, second.id);
  });

  it("enforces pcs_shop_keypad_active_uniq for active PCs and allows reuse after soft-unlink", async () => {
    const [pc1] = await db
      .insert(pcs)
      .values({
        shopId: testShopId,
        label: "PC-01",
        keypadNumber: 1,
        deviceSecretHash: "hash-1",
        offlineOtpSecretEnc: "enc-1",
      })
      .returning();

    await assert.rejects(
      () =>
        db.insert(pcs).values({
          shopId: testShopId,
          label: "PC-02",
          keypadNumber: 1,
          deviceSecretHash: "hash-2",
          offlineOtpSecretEnc: "enc-2",
        }),
      (err: unknown) => isUniqueViolation(err, "pcs_shop_keypad_active_uniq"),
    );

    // Soft-unlink PC-01 -> keypadNumber 1 can now be reused
    await db
      .update(pcs)
      .set({ unlinkedAt: new Date() })
      .where(eq(pcs.id, pc1!.id));

    const [pcReplacement] = await db
      .insert(pcs)
      .values({
        shopId: testShopId,
        label: "PC-01-NEW",
        keypadNumber: 1,
        deviceSecretHash: "hash-3",
        offlineOtpSecretEnc: "enc-3",
      })
      .returning();
    assert.equal(pcReplacement!.keypadNumber, 1);
  });

  it("enforces case-insensitive customer_accounts_shop_username_lower_uniq", async () => {
    await db.insert(customerAccounts).values({
      shopId: testShopId,
      username: "PlayerOne",
      pinHash: "pin-hash",
      balanceSeconds: 3600,
    });

    await assert.rejects(
      () =>
        db.insert(customerAccounts).values({
          shopId: testShopId,
          username: "playerone",
          pinHash: "pin-hash-2",
          balanceSeconds: 0,
        }),
      (err: unknown) =>
        isUniqueViolation(err, "customer_accounts_shop_username_lower_uniq"),
    );
  });

  it("enforces sessions_active_pc_uniq and sessions_active_account_uniq only for active/paused sessions", async () => {
    const [pcA] = await db
      .insert(pcs)
      .values({
        shopId: testShopId,
        label: "PC-A",
        deviceSecretHash: "hash-a",
        offlineOtpSecretEnc: "enc-a",
      })
      .returning();
    const [pcB] = await db
      .insert(pcs)
      .values({
        shopId: testShopId,
        label: "PC-B",
        deviceSecretHash: "hash-b",
        offlineOtpSecretEnc: "enc-b",
      })
      .returning();
    const [acct] = await db
      .insert(customerAccounts)
      .values({
        shopId: testShopId,
        username: "member_sess",
        pinHash: "pin-hash",
        balanceSeconds: 1800,
      })
      .returning();

    // Ended session on PC-A should NOT block a new active session
    await db.insert(sessions).values({
      shopId: testShopId,
      type: "guest",
      currentPcId: pcA!.id,
      status: "ended",
      remainingSeconds: 0,
    });

    // Active member session on PC-A
    await db.insert(sessions).values({
      shopId: testShopId,
      type: "member",
      customerAccountId: acct!.id,
      currentPcId: pcA!.id,
      status: "active",
      remainingSeconds: 1800,
    });

    // Duplicate active/paused session on same PC-A fails
    await assert.rejects(
      () =>
        db.insert(sessions).values({
          shopId: testShopId,
          type: "guest",
          currentPcId: pcA!.id,
          status: "paused",
          remainingSeconds: 600,
        }),
      (err: unknown) => isUniqueViolation(err, "sessions_active_pc_uniq"),
    );

    // Same member active on PC-B simultaneously fails
    await assert.rejects(
      () =>
        db.insert(sessions).values({
          shopId: testShopId,
          type: "member",
          customerAccountId: acct!.id,
          currentPcId: pcB!.id,
          status: "active",
          remainingSeconds: 1800,
        }),
      (err: unknown) => isUniqueViolation(err, "sessions_active_account_uniq"),
    );
  });

  it("enforces sales_ledger_shop_idempotency_uniq while allowing multiple null keys", async () => {
    await db.insert(salesLedger).values({
      shopId: testShopId,
      amountPesos: "20.00",
      minutesGranted: 60,
      source: "manual_cash",
      targetType: "guest_session",
      idempotencyKey: null,
    });
    await db.insert(salesLedger).values({
      shopId: testShopId,
      amountPesos: "20.00",
      minutesGranted: 60,
      source: "manual_cash",
      targetType: "guest_session",
      idempotencyKey: null,
    });

    await db.insert(salesLedger).values({
      shopId: testShopId,
      amountPesos: "50.00",
      minutesGranted: 180,
      source: "offline_code",
      targetType: "guest_session",
      idempotencyKey: "offline-key-1",
    });

    await assert.rejects(
      () =>
        db.insert(salesLedger).values({
          shopId: testShopId,
          amountPesos: "50.00",
          minutesGranted: 180,
          source: "offline_code",
          targetType: "guest_session",
          idempotencyKey: "offline-key-1",
        }),
      (err: unknown) =>
        isUniqueViolation(err, "sales_ledger_shop_idempotency_uniq"),
    );
  });
});
