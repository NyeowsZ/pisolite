import { deleteStorageItem, mutateJsonItem, readJsonItem } from "./storage";

export const OFFLINE_PC_SECRETS_KEY = "pisolite.offline_pc_secrets.v1";
export const OFFLINE_GRANT_QUEUE_KEY = "pisolite.offline_grant_queue.v1";

export interface OfflinePcSecret {
  pc_id: string;
  label: string;
  offline_otp_secret: string;
}

export interface OfflineGrantEntry {
  idempotency_key: string;
  pc_id: string;
  amount_pesos: number;
  minutes_granted: number;
  granted_at: string;
  synced: boolean;
}

export type NewOfflineGrantInput = Omit<OfflineGrantEntry, "synced"> & {
  synced?: boolean;
};

export const offlinePcSecretsStore = {
  async getAll(): Promise<OfflinePcSecret[]> {
    return readJsonItem<OfflinePcSecret[]>(OFFLINE_PC_SECRETS_KEY, []);
  },

  async upsert(entry: OfflinePcSecret): Promise<OfflinePcSecret[]> {
    return mutateJsonItem<OfflinePcSecret[]>(OFFLINE_PC_SECRETS_KEY, [], (current) => {
      const idx = current.findIndex((item) => item.pc_id === entry.pc_id);
      if (idx === -1) {
        return [...current, entry];
      }
      const next = [...current];
      next[idx] = entry;
      return next;
    });
  },

  async upsertMany(entries: OfflinePcSecret[]): Promise<OfflinePcSecret[]> {
    return mutateJsonItem<OfflinePcSecret[]>(OFFLINE_PC_SECRETS_KEY, [], (current) => {
      const byId = new Map<string, OfflinePcSecret>();
      for (const item of current) {
        byId.set(item.pc_id, item);
      }
      for (const entry of entries) {
        byId.set(entry.pc_id, entry);
      }
      return Array.from(byId.values());
    });
  },

  async remove(pcId: string): Promise<OfflinePcSecret[]> {
    return mutateJsonItem<OfflinePcSecret[]>(OFFLINE_PC_SECRETS_KEY, [], (current) =>
      current.filter((item) => item.pc_id !== pcId),
    );
  },

  async clear(): Promise<void> {
    await mutateJsonItem<OfflinePcSecret[]>(OFFLINE_PC_SECRETS_KEY, [], () => []);
    await deleteStorageItem(OFFLINE_PC_SECRETS_KEY);
  },
};

export const offlineGrantQueue = {
  async listAll(): Promise<OfflineGrantEntry[]> {
    return readJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, []);
  },

  async listUnsynced(): Promise<OfflineGrantEntry[]> {
    const all = await readJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, []);
    return all.filter((entry) => !entry.synced);
  },

  async enqueue(grant: NewOfflineGrantInput): Promise<OfflineGrantEntry> {
    const normalized: OfflineGrantEntry = {
      ...grant,
      synced: grant.synced ?? false,
    };
    let storedEntry = normalized;

    await mutateJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, [], (current) => {
      const existing = current.find((item) => item.idempotency_key === normalized.idempotency_key);
      if (existing) {
        storedEntry = existing;
        return current;
      }
      return [...current, normalized];
    });

    return storedEntry;
  },

  async markSynced(idempotencyKeys: string[]): Promise<OfflineGrantEntry[]> {
    const keySet = new Set(idempotencyKeys);
    return mutateJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, [], (current) =>
      current.map((entry) =>
        keySet.has(entry.idempotency_key) ? { ...entry, synced: true } : entry,
      ),
    );
  },

  async clearSynced(): Promise<OfflineGrantEntry[]> {
    return mutateJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, [], (current) =>
      current.filter((entry) => !entry.synced),
    );
  },

  async clearAll(): Promise<void> {
    await mutateJsonItem<OfflineGrantEntry[]>(OFFLINE_GRANT_QUEUE_KEY, [], () => []);
    await deleteStorageItem(OFFLINE_GRANT_QUEUE_KEY);
  },
};
