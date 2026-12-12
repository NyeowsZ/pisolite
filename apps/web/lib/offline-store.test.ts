import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSyncPayload,
  clearSyncedOfflineGrants,
  enqueueOfflineGrant,
  getSecretsLastSyncedAt,
  loadCachedPcSecrets,
  loadOfflineGrantQueue,
  markOfflineGrantsSynced,
  OFFLINE_GRANTS_STORAGE_KEY,
  OFFLINE_SECRETS_STORAGE_KEY,
  removeCachedPcSecret,
  removeQueuedOfflineGrant,
  replaceCachedPcSecrets,
  updateCachedPcLabel,
  upsertCachedPcSecret,
  type StorageLike,
} from "./offline-store";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("offline-store", () => {
  it("replaces, upserts, renames, and removes cached PC offline secrets", () => {
    const storage = createMemoryStorage();
    const syncedAt = "2026-06-15T10:00:00.000Z";

    const initial = replaceCachedPcSecrets(
      [
        { pc_id: "pc-2", label: "PC-02", offline_otp_secret: "bbbb" },
        { pc_id: "pc-1", label: "PC-01", offline_otp_secret: "aaaa" },
      ],
      syncedAt,
      storage,
    );
    assert.deepEqual(
      initial.map((p) => p.label),
      ["PC-01", "PC-02"],
    );
    assert.equal(getSecretsLastSyncedAt(storage), syncedAt);

    upsertCachedPcSecret(
      { pc_id: "pc-3", label: "PC-03", offline_otp_secret: "cccc" },
      syncedAt,
      storage,
    );
    assert.equal(loadCachedPcSecrets(storage).length, 3);

    updateCachedPcLabel("pc-2", "VIP-02", storage);
    assert.equal(
      loadCachedPcSecrets(storage).find((p) => p.pc_id === "pc-2")?.label,
      "VIP-02",
    );

    removeCachedPcSecret("pc-1", storage);
    assert.deepEqual(
      loadCachedPcSecrets(storage).map((p) => p.pc_id),
      ["pc-3", "pc-2"],
    );
  });

  it("queues, deduplicates, syncs, and clears offline cash grants", () => {
    const storage = createMemoryStorage();

    enqueueOfflineGrant(
      {
        idempotency_key: "grant-1",
        pc_id: "pc-1",
        pc_label: "PC-01",
        amount_pesos: 20,
        minutes_granted: 60,
        granted_at: "2026-06-15T10:00:00.000Z",
      },
      storage,
    );
    // Duplicate idempotency_key is ignored
    enqueueOfflineGrant(
      {
        idempotency_key: "grant-1",
        pc_id: "pc-1",
        pc_label: "PC-01",
        amount_pesos: 20,
        minutes_granted: 60,
        granted_at: "2026-06-15T10:00:00.000Z",
      },
      storage,
    );
    enqueueOfflineGrant(
      {
        idempotency_key: "grant-2",
        pc_id: "pc-2",
        pc_label: "PC-02",
        amount_pesos: 50,
        minutes_granted: 180,
        granted_at: "2026-06-15T11:00:00.000Z",
      },
      storage,
    );

    const queue = loadOfflineGrantQueue(storage);
    assert.equal(queue.length, 2);
    assert.equal(queue[0]!.idempotency_key, "grant-2");

    const payload = buildSyncPayload(queue);
    assert.equal(payload.length, 2);
    assert.deepEqual(payload[0], {
      idempotency_key: "grant-2",
      pc_id: "pc-2",
      amount_pesos: 50,
      minutes_granted: 180,
      granted_at: "2026-06-15T11:00:00.000Z",
    });

    markOfflineGrantsSynced(["grant-1"], "2026-06-15T12:00:00.000Z", storage);
    assert.equal(buildSyncPayload(loadOfflineGrantQueue(storage)).length, 1);

    removeQueuedOfflineGrant("grant-2", storage);
    assert.equal(loadOfflineGrantQueue(storage).length, 1);

    clearSyncedOfflineGrants(storage);
    assert.equal(loadOfflineGrantQueue(storage).length, 0);
  });

  it("recovers gracefully from malformed JSON in storage", () => {
    const storage = createMemoryStorage();
    storage.setItem(OFFLINE_SECRETS_STORAGE_KEY, "{broken");
    storage.setItem(OFFLINE_GRANTS_STORAGE_KEY, "not-an-array");
    assert.deepEqual(loadCachedPcSecrets(storage), []);
    assert.deepEqual(loadOfflineGrantQueue(storage), []);
  });
});
