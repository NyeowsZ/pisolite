import { generateIdempotencyKey, type OwnerOfflineSecretEntry } from "./api-client";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CachedPcSecret {
  pc_id: string;
  label: string;
  offline_otp_secret: string;
  synced_at: string;
}

export interface QueuedOfflineGrant {
  idempotency_key: string;
  pc_id: string;
  pc_label: string;
  amount_pesos: number;
  minutes_granted: number;
  granted_at: string;
  synced: boolean;
  synced_at?: string | null;
}

export const OFFLINE_SECRETS_STORAGE_KEY = "pisolite_offline_pc_secrets_v1";
export const OFFLINE_GRANTS_STORAGE_KEY = "pisolite_offline_grant_queue_v1";
export const OFFLINE_SECRETS_META_KEY = "pisolite_offline_secrets_synced_at_v1";

function defaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readJsonArray<T>(
  key: string,
  storage: StorageLike | null = defaultStorage(),
): T[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJson(
  key: string,
  value: unknown,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / private browsing write failures
  }
}

export function loadCachedPcSecrets(
  storage: StorageLike | null = defaultStorage(),
): CachedPcSecret[] {
  const items = readJsonArray<Partial<CachedPcSecret>>(
    OFFLINE_SECRETS_STORAGE_KEY,
    storage,
  );
  return items
    .filter(
      (item): item is CachedPcSecret =>
        typeof item.pc_id === "string" &&
        typeof item.label === "string" &&
        typeof item.offline_otp_secret === "string" &&
        item.offline_otp_secret.length > 0,
    )
    .map((item) => ({
      pc_id: item.pc_id,
      label: item.label,
      offline_otp_secret: item.offline_otp_secret,
      synced_at:
        typeof item.synced_at === "string"
          ? item.synced_at
          : new Date().toISOString(),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function getSecretsLastSyncedAt(
  storage: StorageLike | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(OFFLINE_SECRETS_META_KEY);
  } catch {
    return null;
  }
}

/**
 * Replaces the cached secret list with the authoritative list returned by
 * GET /api/owner/pcs/offline-secrets (removing any unlinked PCs).
 */
export function replaceCachedPcSecrets(
  entries: ReadonlyArray<OwnerOfflineSecretEntry>,
  nowIso = new Date().toISOString(),
  storage: StorageLike | null = defaultStorage(),
): CachedPcSecret[] {
  const next: CachedPcSecret[] = entries
    .map((entry) => ({
      pc_id: entry.pc_id,
      label: entry.label,
      offline_otp_secret: entry.offline_otp_secret,
      synced_at: nowIso,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  writeJson(OFFLINE_SECRETS_STORAGE_KEY, next, storage);
  if (storage) {
    try {
      storage.setItem(OFFLINE_SECRETS_META_KEY, nowIso);
    } catch {
      // Ignore storage error
    }
  }
  return next;
}

export function upsertCachedPcSecret(
  entry: OwnerOfflineSecretEntry,
  nowIso = new Date().toISOString(),
  storage: StorageLike | null = defaultStorage(),
): CachedPcSecret[] {
  const existing = loadCachedPcSecrets(storage).filter(
    (item) => item.pc_id !== entry.pc_id,
  );
  const next: CachedPcSecret[] = [
    ...existing,
    {
      pc_id: entry.pc_id,
      label: entry.label,
      offline_otp_secret: entry.offline_otp_secret,
      synced_at: nowIso,
    },
  ].sort((a, b) => a.label.localeCompare(b.label));

  writeJson(OFFLINE_SECRETS_STORAGE_KEY, next, storage);
  return next;
}

export function updateCachedPcLabel(
  pcId: string,
  label: string,
  storage: StorageLike | null = defaultStorage(),
): CachedPcSecret[] {
  const next = loadCachedPcSecrets(storage)
    .map((item) => (item.pc_id === pcId ? { ...item, label } : item))
    .sort((a, b) => a.label.localeCompare(b.label));
  writeJson(OFFLINE_SECRETS_STORAGE_KEY, next, storage);
  return next;
}

export function removeCachedPcSecret(
  pcId: string,
  storage: StorageLike | null = defaultStorage(),
): CachedPcSecret[] {
  const next = loadCachedPcSecrets(storage).filter(
    (item) => item.pc_id !== pcId,
  );
  writeJson(OFFLINE_SECRETS_STORAGE_KEY, next, storage);
  return next;
}

export function loadOfflineGrantQueue(
  storage: StorageLike | null = defaultStorage(),
): QueuedOfflineGrant[] {
  const items = readJsonArray<Partial<QueuedOfflineGrant>>(
    OFFLINE_GRANTS_STORAGE_KEY,
    storage,
  );
  return items
    .filter(
      (item): item is QueuedOfflineGrant =>
        typeof item.idempotency_key === "string" &&
        typeof item.pc_id === "string" &&
        typeof item.amount_pesos === "number" &&
        typeof item.minutes_granted === "number" &&
        typeof item.granted_at === "string",
    )
    .map((item) => ({
      idempotency_key: item.idempotency_key,
      pc_id: item.pc_id,
      pc_label: typeof item.pc_label === "string" ? item.pc_label : "PC",
      amount_pesos: item.amount_pesos,
      minutes_granted: item.minutes_granted,
      granted_at: item.granted_at,
      synced: Boolean(item.synced),
      synced_at: item.synced_at ?? null,
    }))
    .sort((a, b) => Date.parse(b.granted_at) - Date.parse(a.granted_at));
}

export function enqueueOfflineGrant(
  input: {
    pc_id: string;
    pc_label: string;
    amount_pesos: number;
    minutes_granted: number;
    granted_at?: string;
    idempotency_key?: string;
  },
  storage: StorageLike | null = defaultStorage(),
): QueuedOfflineGrant[] {
  const existing = loadOfflineGrantQueue(storage);
  const key = input.idempotency_key ?? generateIdempotencyKey();
  if (existing.some((g) => g.idempotency_key === key)) {
    return existing;
  }

  const nextItem: QueuedOfflineGrant = {
    idempotency_key: key,
    pc_id: input.pc_id,
    pc_label: input.pc_label,
    amount_pesos: Math.round(input.amount_pesos),
    minutes_granted: Math.round(input.minutes_granted),
    granted_at: input.granted_at ?? new Date().toISOString(),
    synced: false,
    synced_at: null,
  };

  const next = [nextItem, ...existing];
  writeJson(OFFLINE_GRANTS_STORAGE_KEY, next, storage);
  return next;
}

export function removeQueuedOfflineGrant(
  idempotencyKey: string,
  storage: StorageLike | null = defaultStorage(),
): QueuedOfflineGrant[] {
  const next = loadOfflineGrantQueue(storage).filter(
    (g) => g.idempotency_key !== idempotencyKey,
  );
  writeJson(OFFLINE_GRANTS_STORAGE_KEY, next, storage);
  return next;
}

export function markOfflineGrantsSynced(
  idempotencyKeys: ReadonlyArray<string>,
  nowIso = new Date().toISOString(),
  storage: StorageLike | null = defaultStorage(),
): QueuedOfflineGrant[] {
  const keySet = new Set(idempotencyKeys);
  const next = loadOfflineGrantQueue(storage).map((g) =>
    keySet.has(g.idempotency_key)
      ? { ...g, synced: true, synced_at: nowIso }
      : g,
  );
  writeJson(OFFLINE_GRANTS_STORAGE_KEY, next, storage);
  return next;
}

export function clearSyncedOfflineGrants(
  storage: StorageLike | null = defaultStorage(),
): QueuedOfflineGrant[] {
  const next = loadOfflineGrantQueue(storage).filter((g) => !g.synced);
  writeJson(OFFLINE_GRANTS_STORAGE_KEY, next, storage);
  return next;
}

export function buildSyncPayload(
  queue: ReadonlyArray<QueuedOfflineGrant>,
): Array<{
  idempotency_key: string;
  pc_id: string;
  amount_pesos: number;
  minutes_granted: number;
  granted_at: string;
}> {
  return queue
    .filter((g) => !g.synced)
    .slice(0, 200)
    .map((g) => ({
      idempotency_key: g.idempotency_key,
      pc_id: g.pc_id,
      amount_pesos: g.amount_pesos,
      minutes_granted: g.minutes_granted,
      granted_at: g.granted_at,
    }));
}
