export interface StorageBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

interface SecureStoreModule {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const memoryFallbackStore = new Map<string, string>();
const memoryCache = new Map<string, string | null>();
const keyWriteQueues = new Map<string, Promise<unknown>>();

let customBackend: StorageBackend | null = null;
let cachedDefaultBackend: StorageBackend | null = null;

function createWebStorageBackend(): StorageBackend | null {
  try {
    const g = globalThis as unknown as {
      window?: { localStorage?: Storage };
      localStorage?: Storage;
    };
    const ls = g.window?.localStorage ?? g.localStorage;
    if (!ls || typeof ls.getItem !== "function") {
      return null;
    }
    return {
      async getItem(key: string): Promise<string | null> {
        try {
          return ls.getItem(key);
        } catch {
          return null;
        }
      },
      async setItem(key: string, value: string): Promise<void> {
        ls.setItem(key, value);
      },
      async deleteItem(key: string): Promise<void> {
        ls.removeItem(key);
      },
    };
  } catch {
    return null;
  }
}

function createSecureStoreBackend(): StorageBackend | null {
  try {
    // Lazy require avoids crashing in Node/tsx test environments where native modules do not exist.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const secureStore = require("expo-secure-store") as SecureStoreModule;
    if (
      !secureStore ||
      typeof secureStore.getItemAsync !== "function" ||
      typeof secureStore.setItemAsync !== "function" ||
      typeof secureStore.deleteItemAsync !== "function"
    ) {
      return null;
    }
    return {
      getItem: (key: string) => secureStore.getItemAsync(key),
      setItem: (key: string, value: string) => secureStore.setItemAsync(key, value),
      deleteItem: (key: string) => secureStore.deleteItemAsync(key),
    };
  } catch {
    return null;
  }
}

function createMemoryBackend(): StorageBackend {
  return {
    async getItem(key: string): Promise<string | null> {
      return memoryFallbackStore.has(key) ? (memoryFallbackStore.get(key) ?? null) : null;
    },
    async setItem(key: string, value: string): Promise<void> {
      memoryFallbackStore.set(key, value);
    },
    async deleteItem(key: string): Promise<void> {
      memoryFallbackStore.delete(key);
    },
  };
}

function getBackend(): StorageBackend {
  if (customBackend) {
    return customBackend;
  }
  if (!cachedDefaultBackend) {
    cachedDefaultBackend =
      createWebStorageBackend() ?? createSecureStoreBackend() ?? createMemoryBackend();
  }
  return cachedDefaultBackend;
}

/**
 * Inject a custom StorageBackend (primarily for unit tests).
 */
export function setStorageBackend(backend: StorageBackend | null): void {
  customBackend = backend;
  cachedDefaultBackend = null;
  memoryCache.clear();
  keyWriteQueues.clear();
}

/**
 * Clear in-memory caches and fallback store (useful on logout or between tests).
 */
export function resetStorageMemoryCache(): void {
  memoryCache.clear();
  memoryFallbackStore.clear();
  keyWriteQueues.clear();
}

export async function getStorageItem(key: string): Promise<string | null> {
  const pending = keyWriteQueues.get(key);
  if (pending) {
    await pending.catch(() => undefined);
  }
  if (memoryCache.has(key)) {
    return memoryCache.get(key) ?? null;
  }
  const value = await getBackend().getItem(key);
  memoryCache.set(key, value);
  return value;
}

export async function setStorageItem(key: string, value: string): Promise<void> {
  await getBackend().setItem(key, value);
  memoryCache.set(key, value);
}

export async function deleteStorageItem(key: string): Promise<void> {
  await getBackend().deleteItem(key);
  memoryCache.set(key, null);
}

/**
 * Read a JSON value, awaiting any in-flight serialized mutations on the same key first.
 */
export async function readJsonItem<T>(key: string, defaultValue: T): Promise<T> {
  const raw = await getStorageItem(key);
  if (raw === null) {
    return defaultValue;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return defaultValue;
  }
}

/**
 * Serialize read-modify-write JSON mutations on a key via a Promise chain.
 * Prevents concurrent writes from clobbering each other in SecureStore/localStorage.
 */
export function mutateJsonItem<T>(
  key: string,
  defaultValue: T,
  updater: (current: T) => T | Promise<T>,
): Promise<T> {
  const previous = keyWriteQueues.get(key) ?? Promise.resolve();

  const nextTask = previous
    .catch(() => undefined)
    .then(async (): Promise<T> => {
      let current: T = defaultValue;
      const raw = memoryCache.has(key)
        ? (memoryCache.get(key) ?? null)
        : await getBackend().getItem(key);

      if (raw !== null) {
        try {
          current = JSON.parse(raw) as T;
        } catch {
          current = defaultValue;
        }
      }

      const updated = await updater(current);
      const serialized = JSON.stringify(updated);
      await getBackend().setItem(key, serialized);
      memoryCache.set(key, serialized);
      return updated;
    });

  // Track the queue tail with a non-rejecting wrapper so a single failure never poisons later writes.
  const queueTail = nextTask.then(
    () => undefined,
    () => undefined,
  );
  keyWriteQueues.set(key, queueTail);

  void queueTail.finally(() => {
    if (keyWriteQueues.get(key) === queueTail) {
      keyWriteQueues.delete(key);
    }
  });

  return nextTask;
}
