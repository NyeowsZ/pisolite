import type { OwnerRealtimeEventType } from "@pisolite/shared";

export type OwnerQueryDomain =
  | "shop"
  | "pcs"
  | "accounts"
  | "sales"
  | "time-logs"
  | "offline-secrets";

export interface SalesQueryFilters {
  from?: string;
  to?: string;
}

export interface TimeLogsQueryFilters {
  pc_id?: string;
  from?: string;
  to?: string;
}

/**
 * Centralized, prefix-addressable TanStack Query v5 keys for the Owner Mobile App.
 */
export const ownerQueryKeys = {
  all: ["owner"] as const,
  shop: () => [...ownerQueryKeys.all, "shop"] as const,
  pcs: () => [...ownerQueryKeys.all, "pcs"] as const,
  pc: (pcId: string) => [...ownerQueryKeys.pcs(), pcId] as const,
  accounts: () => [...ownerQueryKeys.all, "accounts"] as const,
  account: (accountId: string) => [...ownerQueryKeys.accounts(), accountId] as const,
  sales: (filters?: SalesQueryFilters) =>
    filters
      ? ([...ownerQueryKeys.all, "sales", filters] as const)
      : ([...ownerQueryKeys.all, "sales"] as const),
  timeLogs: (filters?: TimeLogsQueryFilters) =>
    filters
      ? ([...ownerQueryKeys.all, "time-logs", filters] as const)
      : ([...ownerQueryKeys.all, "time-logs"] as const),
  offlineSecrets: () => [...ownerQueryKeys.all, "offline-secrets"] as const,
} as const;

/**
 * Maps thin Supabase Realtime Broadcast events strictly to their affected query domains.
 */
export function mapRealtimeEventsToDomains(
  events: ReadonlyArray<OwnerRealtimeEventType>,
): OwnerQueryDomain[] {
  const domains = new Set<OwnerQueryDomain>();
  for (const evt of events) {
    if (evt === "pc_updated") {
      domains.add("pcs");
      domains.add("time-logs");
    } else if (evt === "account_updated") {
      domains.add("accounts");
    } else if (evt === "shop_updated") {
      domains.add("shop");
    } else if (evt === "sales_updated") {
      domains.add("sales");
    }
  }
  return Array.from(domains);
}
