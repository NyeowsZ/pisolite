import type {
  CustomerAccountDto,
  RatePreset,
  SalesEntryDto,
  UsageEntryDto,
} from "@pisolite/shared";
import type {
  OfflineGrantSyncItem,
  SyncOfflineGrantsResponse,
} from "./api-client";
import type { OfflineGrantEntry } from "./offline-store";

// ---------- Customer Accounts ----------

export type AccountStatusFilter = "all" | "active" | "banned";

export function balanceSecondsToMinutes(balanceSeconds: number): number {
  if (!Number.isFinite(balanceSeconds) || balanceSeconds <= 0) {
    return 0;
  }
  return Math.floor(balanceSeconds / 60);
}

export function formatBalanceMinutes(balanceSeconds: number): string {
  const totalMinutes = balanceSecondsToMinutes(balanceSeconds);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) {
    return `${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return `${hours}h 0m`;
  }
  return `${mins}m`;
}

export function filterCustomerAccounts(
  accounts: ReadonlyArray<CustomerAccountDto>,
  query: string,
  statusFilter: AccountStatusFilter = "all",
): CustomerAccountDto[] {
  const normalizedQuery = query.trim().toLowerCase();

  return accounts
    .filter((account) => {
      if (statusFilter !== "all" && account.status !== statusFilter) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }
      const inUsername = account.username.toLowerCase().includes(normalizedQuery);
      const inPc = account.active_pc_label
        ? account.active_pc_label.toLowerCase().includes(normalizedQuery)
        : false;
      return inUsername || inPc;
    })
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "active" ? -1 : 1;
      }
      return a.username.localeCompare(b.username);
    });
}

export interface NewAccountValidationInput {
  username: string;
  pin: string;
  initialMinutesText?: string;
  amountPesosText?: string;
}

export interface NewAccountValidationResult {
  valid: boolean;
  error?: string;
  username: string;
  pin: string;
  initial_minutes?: number;
  amount_pesos?: number;
}

export function validateNewAccountInput(
  input: NewAccountValidationInput,
): NewAccountValidationResult {
  const username = input.username.trim();
  const pin = input.pin.trim();

  if (username.length < 3) {
    return {
      valid: false,
      error: "Username must be at least 3 characters.",
      username,
      pin,
    };
  }

  if (!/^[a-zA-Z0-9._-]+$/.test(username)) {
    return {
      valid: false,
      error: "Username can only contain letters, numbers, '.', '_' or '-'.",
      username,
      pin,
    };
  }

  if (!/^\d{4,8}$/.test(pin)) {
    return {
      valid: false,
      error: "PIN must be 4 to 8 digits.",
      username,
      pin,
    };
  }

  const rawMinutes = (input.initialMinutesText ?? "").trim();
  const rawPesos = (input.amountPesosText ?? "").trim();

  if (!rawMinutes && !rawPesos) {
    return { valid: true, username, pin };
  }

  const minutes = rawMinutes ? Number(rawMinutes) : 0;
  const pesos = rawPesos ? Number(rawPesos) : 0;

  if (!Number.isInteger(minutes) || minutes < 0) {
    return {
      valid: false,
      error: "Initial minutes must be a non-negative whole number.",
      username,
      pin,
    };
  }

  if (!Number.isInteger(pesos) || pesos < 0) {
    return {
      valid: false,
      error: "Initial PHP amount must be a non-negative whole number.",
      username,
      pin,
    };
  }

  return {
    valid: true,
    username,
    pin,
    ...(minutes > 0 ? { initial_minutes: minutes, amount_pesos: pesos } : {}),
  };
}

export interface TopupValidationResult {
  valid: boolean;
  error?: string;
  minutes: number;
  amount_pesos: number;
}

export function validateTopupInput(
  minutesText: string,
  amountPesosText: string,
): TopupValidationResult {
  const minutes = Number(minutesText.trim());
  const amountPesos = Number(amountPesosText.trim());

  if (!Number.isInteger(minutes) || minutes <= 0) {
    return {
      valid: false,
      error: "Minutes must be a positive whole number.",
      minutes: 0,
      amount_pesos: 0,
    };
  }

  if (!Number.isInteger(amountPesos) || amountPesos < 0) {
    return {
      valid: false,
      error: "PHP amount must be a non-negative whole number.",
      minutes,
      amount_pesos: 0,
    };
  }

  return {
    valid: true,
    minutes,
    amount_pesos: amountPesos,
  };
}

// ---------- Sales & Usage ----------

export type SalesPeriodPreset = "today" | "7d" | "30d";
export type SalesSourceFilter = "all" | SalesEntryDto["source"];

export function getSalesDateRange(
  preset: SalesPeriodPreset,
  nowMs: number = Date.now(),
): { from: string } {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  if (preset === "7d") {
    d.setDate(d.getDate() - 6);
  } else if (preset === "30d") {
    d.setDate(d.getDate() - 29);
  }
  return { from: d.toISOString() };
}

export interface SalesSummary {
  totalPesos: number;
  totalMinutes: number;
  totalHours: number;
  transactionCount: number;
  bySource: Record<SalesEntryDto["source"], number>;
}

export function aggregateSalesSummary(
  entries: ReadonlyArray<SalesEntryDto>,
): SalesSummary {
  let totalPesos = 0;
  let totalMinutes = 0;
  const bySource: Record<SalesEntryDto["source"], number> = {
    manual_cash: 0,
    remote_owner: 0,
    offline_code: 0,
  };

  for (const entry of entries) {
    const pesos = Number.isFinite(entry.amount_pesos) ? entry.amount_pesos : 0;
    const mins = Number.isFinite(entry.minutes_granted) ? entry.minutes_granted : 0;
    totalPesos += pesos;
    totalMinutes += mins;
    if (entry.source in bySource) {
      bySource[entry.source] += pesos;
    }
  }

  return {
    totalPesos,
    totalMinutes,
    totalHours: Math.round((totalMinutes / 60) * 10) / 10,
    transactionCount: entries.length,
    bySource,
  };
}

export function filterSalesEntries(
  entries: ReadonlyArray<SalesEntryDto>,
  sourceFilter: SalesSourceFilter = "all",
): SalesEntryDto[] {
  return entries
    .filter((entry) => sourceFilter === "all" || entry.source === sourceFilter)
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
}

export function formatSalesSourceLabel(source: SalesEntryDto["source"]): string {
  switch (source) {
    case "remote_owner":
      return "Remote";
    case "manual_cash":
      return "Manual Cash";
    case "offline_code":
      return "Offline Code";
  }
}

export function formatSalesTargetLabel(
  targetType: SalesEntryDto["target_type"],
): string {
  return targetType === "account_topup" ? "Account Top-Up" : "Guest Session";
}

export function formatDurationHours(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) {
    return "0.0h";
  }
  const hours = totalMinutes / 60;
  return `${hours.toFixed(1)}h`;
}

export interface UsageSummary {
  totalSeconds: number;
  totalMinutes: number;
  totalHours: number;
  sessionCount: number;
}

export function aggregateUsageSummary(
  entries: ReadonlyArray<UsageEntryDto>,
): UsageSummary {
  let totalSeconds = 0;
  for (const entry of entries) {
    if (Number.isFinite(entry.seconds_consumed) && entry.seconds_consumed > 0) {
      totalSeconds += entry.seconds_consumed;
    }
  }
  const totalMinutes = Math.round(totalSeconds / 60);
  return {
    totalSeconds,
    totalMinutes,
    totalHours: Math.round((totalSeconds / 3600) * 10) / 10,
    sessionCount: entries.length,
  };
}

// ---------- Offline Grant Sync Reconciliation ----------

export function buildOfflineGrantSyncPayload(
  entries: ReadonlyArray<OfflineGrantEntry>,
): OfflineGrantSyncItem[] {
  const seen = new Set<string>();
  const payload: OfflineGrantSyncItem[] = [];

  for (const entry of entries) {
    if (entry.synced) continue;
    if (!entry.idempotency_key || seen.has(entry.idempotency_key)) continue;
    seen.add(entry.idempotency_key);
    payload.push({
      idempotency_key: entry.idempotency_key,
      pc_id: entry.pc_id,
      amount_pesos: entry.amount_pesos,
      minutes_granted: entry.minutes_granted,
      granted_at: entry.granted_at,
    });
  }

  return payload;
}

export interface OfflineSyncReconciliation {
  syncedKeys: string[];
  syncedCount: number;
  skippedCount: number;
  summaryMessage: string;
}

export function reconcileOfflineGrantSyncResult(
  submittedItems: ReadonlyArray<OfflineGrantSyncItem>,
  response: SyncOfflineGrantsResponse,
): OfflineSyncReconciliation {
  const syncedKeys = submittedItems.map((item) => item.idempotency_key);
  const syncedCount =
    typeof response.synced === "number" ? response.synced : syncedKeys.length;
  const skippedCount =
    typeof response.skipped === "number" ? response.skipped : 0;

  let summaryMessage: string;
  if (syncedCount > 0 && skippedCount > 0) {
    summaryMessage = `Synced ${syncedCount} grant${syncedCount === 1 ? "" : "s"} (${skippedCount} already recorded).`;
  } else if (syncedCount > 0) {
    summaryMessage = `Synced ${syncedCount} offline grant${syncedCount === 1 ? "" : "s"}.`;
  } else if (skippedCount > 0) {
    summaryMessage = `${skippedCount} grant${skippedCount === 1 ? "" : "s"} already synced on server.`;
  } else {
    summaryMessage = "Offline grant queue is up to date.";
  }

  return {
    syncedKeys,
    syncedCount,
    skippedCount,
    summaryMessage,
  };
}

// ---------- Shop Settings ----------

export interface ShopSettingsValidationInput {
  name: string;
  graceMinutesText: string;
  lowTimeAlertMinutesText: string;
  ratePresets: ReadonlyArray<RatePreset>;
}

export interface ShopSettingsValidationResult {
  valid: boolean;
  error?: string;
  name: string;
  grace_minutes: number;
  low_time_alert_minutes: number;
  rate_presets: RatePreset[];
}

export function validateShopSettingsInput(
  input: ShopSettingsValidationInput,
): ShopSettingsValidationResult {
  const name = input.name.trim();
  const graceMinutes = Number(input.graceMinutesText.trim());
  const lowTimeAlertMinutes = Number(input.lowTimeAlertMinutesText.trim());

  if (name.length < 2) {
    return {
      valid: false,
      error: "Shop name must be at least 2 characters.",
      name,
      grace_minutes: 5,
      low_time_alert_minutes: 5,
      rate_presets: [],
    };
  }

  if (!Number.isInteger(graceMinutes) || graceMinutes < 1 || graceMinutes > 60) {
    return {
      valid: false,
      error: "Grace period must be a whole number between 1 and 60 minutes.",
      name,
      grace_minutes: 5,
      low_time_alert_minutes: 5,
      rate_presets: [],
    };
  }

  if (
    !Number.isInteger(lowTimeAlertMinutes) ||
    lowTimeAlertMinutes < 1 ||
    lowTimeAlertMinutes > 60
  ) {
    return {
      valid: false,
      error: "Low-time alert must be a whole number between 1 and 60 minutes.",
      name,
      grace_minutes: graceMinutes,
      low_time_alert_minutes: 5,
      rate_presets: [],
    };
  }

  if (input.ratePresets.length === 0) {
    return {
      valid: false,
      error: "At least one pricing preset is required.",
      name,
      grace_minutes: graceMinutes,
      low_time_alert_minutes: lowTimeAlertMinutes,
      rate_presets: [],
    };
  }

  const normalizedPresets: RatePreset[] = [];
  for (const preset of input.ratePresets) {
    const label = preset.label.trim();
    if (!label) {
      return {
        valid: false,
        error: "Every pricing preset must have a label.",
        name,
        grace_minutes: graceMinutes,
        low_time_alert_minutes: lowTimeAlertMinutes,
        rate_presets: [],
      };
    }
    if (!Number.isInteger(preset.minutes) || preset.minutes <= 0) {
      return {
        valid: false,
        error: `Preset "${label}" must have positive whole minutes.`,
        name,
        grace_minutes: graceMinutes,
        low_time_alert_minutes: lowTimeAlertMinutes,
        rate_presets: [],
      };
    }
    if (!Number.isInteger(preset.amount_pesos) || preset.amount_pesos < 0) {
      return {
        valid: false,
        error: `Preset "${label}" must have a non-negative PHP amount.`,
        name,
        grace_minutes: graceMinutes,
        low_time_alert_minutes: lowTimeAlertMinutes,
        rate_presets: [],
      };
    }
    normalizedPresets.push({
      id: preset.id,
      label,
      minutes: preset.minutes,
      amount_pesos: preset.amount_pesos,
      version: Math.max(1, Math.floor(preset.version || 1)),
    });
  }

  return {
    valid: true,
    name,
    grace_minutes: graceMinutes,
    low_time_alert_minutes: lowTimeAlertMinutes,
    rate_presets: normalizedPresets,
  };
}
