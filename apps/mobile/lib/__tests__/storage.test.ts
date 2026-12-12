import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  deleteStorageItem,
  getStorageItem,
  mutateJsonItem,
  readJsonItem,
  resetStorageMemoryCache,
  setStorageBackend,
  setStorageItem,
  type StorageBackend,
} from "../storage";

function createMockBackend(delayMs = 0) {
  const store = new Map<string, string>();
  let getCalls = 0;
  let setCalls = 0;
  let deleteCalls = 0;

  const wait = () =>
    delayMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, delayMs)) : Promise.resolve();

  const backend: StorageBackend = {
    async getItem(key: string) {
      getCalls += 1;
      await wait();
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    async setItem(key: string, value: string) {
      setCalls += 1;
      await wait();
      store.set(key, value);
    },
    async deleteItem(key: string) {
      deleteCalls += 1;
      await wait();
      store.delete(key);
    },
  };

  return {
    backend,
    store,
    getStats: () => ({ getCalls, setCalls, deleteCalls }),
  };
}

describe("storage", () => {
  beforeEach(() => {
    setStorageBackend(null);
    resetStorageMemoryCache();
  });

  it("caches reads in memory and updates cache on set/delete", async () => {
    const mock = createMockBackend();
    mock.store.set("token", "abc-123");
    setStorageBackend(mock.backend);

    const first = await getStorageItem("token");
    const second = await getStorageItem("token");
    assert.equal(first, "abc-123");
    assert.equal(second, "abc-123");
    assert.equal(mock.getStats().getCalls, 1);

    await setStorageItem("token", "xyz-789");
    assert.equal(await getStorageItem("token"), "xyz-789");
    assert.equal(mock.getStats().getCalls, 1);

    await deleteStorageItem("token");
    assert.equal(await getStorageItem("token"), null);
    assert.equal(mock.getStats().deleteCalls, 1);
  });

  it("serializes concurrent mutateJsonItem writes without clobbering", async () => {
    const mock = createMockBackend(5);
    setStorageBackend(mock.backend);

    const writes = Array.from({ length: 10 }, (_, idx) =>
      mutateJsonItem<number[]>("items", [], async (current) => {
        // Simulate async work inside updater
        await new Promise((r) => setTimeout(r, 2));
        return [...current, idx];
      }),
    );

    await Promise.all(writes);
    const finalItems = await readJsonItem<number[]>("items", []);
    assert.deepEqual(finalItems, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("readJsonItem awaits in-flight writes on the same key", async () => {
    const mock = createMockBackend(10);
    setStorageBackend(mock.backend);

    const writePromise = mutateJsonItem<string[]>("list", [], (curr) => [...curr, "first"]);
    const readPromise = readJsonItem<string[]>("list", []);

    const [, readResult] = await Promise.all([writePromise, readPromise]);
    assert.deepEqual(readResult, ["first"]);
  });

  it("recovers queue after a failed updater without poisoning subsequent writes", async () => {
    const mock = createMockBackend();
    setStorageBackend(mock.backend);

    await assert.rejects(
      () =>
        mutateJsonItem<string[]>("list", [], () => {
          throw new Error("boom");
        }),
      /boom/,
    );

    const next = await mutateJsonItem<string[]>("list", [], (curr) => [...curr, "ok"]);
    assert.deepEqual(next, ["ok"]);
  });

  it("falls back to defaultValue on corrupt JSON", async () => {
    const mock = createMockBackend();
    mock.store.set("corrupt", "{not-valid-json");
    setStorageBackend(mock.backend);

    const value = await readJsonItem<string[]>("corrupt", ["fallback"]);
    assert.deepEqual(value, ["fallback"]);
  });
});
