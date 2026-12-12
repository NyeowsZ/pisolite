import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  offlineGrantQueue,
  offlinePcSecretsStore,
  type OfflinePcSecret,
} from "../offline-store";
import { resetStorageMemoryCache, setStorageBackend } from "../storage";

describe("offline-store", () => {
  beforeEach(() => {
    setStorageBackend(null);
    resetStorageMemoryCache();
  });

  describe("offlinePcSecretsStore", () => {
    it("supports upsert, upsertMany, getAll, remove, and clear", async () => {
      assert.deepEqual(await offlinePcSecretsStore.getAll(), []);

      const pc1: OfflinePcSecret = {
        pc_id: "pc-1",
        label: "PC-01",
        offline_otp_secret: "aa".repeat(32),
      };
      await offlinePcSecretsStore.upsert(pc1);
      assert.deepEqual(await offlinePcSecretsStore.getAll(), [pc1]);

      // Update existing pc-1
      const pc1Updated: OfflinePcSecret = { ...pc1, label: "VIP-01" };
      await offlinePcSecretsStore.upsert(pc1Updated);
      assert.deepEqual(await offlinePcSecretsStore.getAll(), [pc1Updated]);

      // Upsert many merges and updates
      const pc2: OfflinePcSecret = {
        pc_id: "pc-2",
        label: "PC-02",
        offline_otp_secret: "bb".repeat(32),
      };
      const merged = await offlinePcSecretsStore.upsertMany([
        { ...pc1Updated, label: "VIP-01-NEW" },
        pc2,
      ]);
      assert.equal(merged.length, 2);
      assert.equal(merged.find((p) => p.pc_id === "pc-1")?.label, "VIP-01-NEW");
      assert.equal(merged.find((p) => p.pc_id === "pc-2")?.label, "PC-02");

      // Remove one
      const afterRemove = await offlinePcSecretsStore.remove("pc-1");
      assert.deepEqual(afterRemove, [pc2]);

      // Clear all
      await offlinePcSecretsStore.clear();
      assert.deepEqual(await offlinePcSecretsStore.getAll(), []);
    });
  });

  describe("offlineGrantQueue", () => {
    it("enqueues, dedupes by idempotency_key, lists unsynced, marks synced, and clears synced", async () => {
      const g1 = await offlineGrantQueue.enqueue({
        idempotency_key: "key-1",
        pc_id: "pc-1",
        amount_pesos: 20,
        minutes_granted: 60,
        granted_at: "2026-01-01T10:00:00.000Z",
      });
      assert.equal(g1.synced, false);

      // Duplicate idempotency_key should not create a second entry
      const dup = await offlineGrantQueue.enqueue({
        idempotency_key: "key-1",
        pc_id: "pc-1",
        amount_pesos: 99,
        minutes_granted: 999,
        granted_at: "2026-01-01T10:05:00.000Z",
      });
      assert.equal(dup.amount_pesos, 20);
      assert.equal((await offlineGrantQueue.listAll()).length, 1);

      await offlineGrantQueue.enqueue({
        idempotency_key: "key-2",
        pc_id: "pc-2",
        amount_pesos: 15,
        minutes_granted: 30,
        granted_at: "2026-01-01T10:10:00.000Z",
      });

      assert.equal((await offlineGrantQueue.listUnsynced()).length, 2);

      await offlineGrantQueue.markSynced(["key-1"]);
      const unsynced = await offlineGrantQueue.listUnsynced();
      assert.equal(unsynced.length, 1);
      assert.equal(unsynced[0]?.idempotency_key, "key-2");

      const remaining = await offlineGrantQueue.clearSynced();
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0]?.idempotency_key, "key-2");

      await offlineGrantQueue.clearAll();
      assert.deepEqual(await offlineGrantQueue.listAll(), []);
    });

    it("handles concurrent enqueues without losing entries", async () => {
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          offlineGrantQueue.enqueue({
            idempotency_key: `concurrent-${i}`,
            pc_id: "pc-1",
            amount_pesos: 10,
            minutes_granted: 30,
            granted_at: `2026-01-01T10:0${i}:00.000Z`,
          }),
        ),
      );
      const all = await offlineGrantQueue.listUnsynced();
      assert.equal(all.length, 8);
    });
  });
});
