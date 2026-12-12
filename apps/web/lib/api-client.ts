import type {
  ApiErrorEnvelope,
  CustomerAccountDto,
  PcDto,
  RatePreset,
  SalesEntryDto,
  ShopDto,
  UsageEntryDto,
} from "@pisolite/shared";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly meta?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

export interface OwnerFetchOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

export type OwnerRequestContext = Pick<
  OwnerFetchOptions,
  "token" | "onUnauthorized" | "fetchImpl"
>;

export async function ownerFetch<T>(
  path: string,
  options?: OwnerFetchOptions,
): Promise<T> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options?.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }

  const res = await fetchFn(path, {
    method: options?.method ?? (options?.body !== undefined ? "POST" : "GET"),
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  if (res.status === 401) {
    options?.onUnauthorized?.();
  }

  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const errEnv = parsed as Partial<ApiErrorEnvelope> | null;
    const code = errEnv?.error?.code ?? "HTTP_ERROR";
    const message = errEnv?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiClientError(res.status, code, message, errEnv?.error?.meta);
  }

  return parsed as T;
}

export function formatDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

export function formatMinutesReadable(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const totalMins = Math.floor(clamped / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  if (totalMins > 0) return `${mins}m`;
  if (clamped > 0) return `${clamped}s`;
  return "0m";
}

export function formatPesos(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatRelativeTime(
  isoString: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!isoString) return "Never";
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return "Unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

export function formatTimestamp(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type DateRangePreset = "today" | "yesterday" | "7d" | "30d";

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getManilaDateRange(
  preset: DateRangePreset,
  now = new Date(),
): { from: string; to: string } {
  const manilaMs = now.getTime() + MANILA_OFFSET_MS;
  const manilaDate = new Date(manilaMs);
  const todayStartUtcMs =
    Date.UTC(
      manilaDate.getUTCFullYear(),
      manilaDate.getUTCMonth(),
      manilaDate.getUTCDate(),
      0,
      0,
      0,
      0,
    ) - MANILA_OFFSET_MS;
  const todayEndUtcMs = todayStartUtcMs + DAY_MS - 1;

  if (preset === "today") {
    return {
      from: new Date(todayStartUtcMs).toISOString(),
      to: new Date(todayEndUtcMs).toISOString(),
    };
  }
  if (preset === "yesterday") {
    return {
      from: new Date(todayStartUtcMs - DAY_MS).toISOString(),
      to: new Date(todayStartUtcMs - 1).toISOString(),
    };
  }
  const daysBack = preset === "7d" ? 6 : 29;
  return {
    from: new Date(todayStartUtcMs - daysBack * DAY_MS).toISOString(),
    to: new Date(todayEndUtcMs).toISOString(),
  };
}

export function isJwtExpired(
  token: string,
  skewSeconds = 30,
  nowMs = Date.now(),
): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return true;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (base64.length % 4)) % 4;
    const padded = base64 + "=".repeat(padLen);
    const decoded = atob(padded);
    const payload = JSON.parse(decoded) as { exp?: number };
    if (typeof payload.exp !== "number") return false;
    return payload.exp * 1000 <= nowMs + skewSeconds * 1000;
  } catch {
    return true;
  }
}

export function suggestNextKeypadNumber(
  pcs: ReadonlyArray<Pick<PcDto, "keypad_number">>,
): number {
  const used = new Set(
    pcs
      .map((p) => p.keypad_number)
      .filter((n): n is number => typeof n === "number" && n >= 1),
  );
  let candidate = 1;
  while (used.has(candidate) && candidate < 999) {
    candidate += 1;
  }
  return candidate;
}

export function nextRatePresetVersion(
  prev: Pick<RatePreset, "label" | "minutes" | "amount_pesos" | "version"> | undefined,
  next: Pick<RatePreset, "label" | "minutes" | "amount_pesos">,
): number {
  if (!prev) return 1;
  const changed =
    prev.label !== next.label ||
    prev.minutes !== next.minutes ||
    prev.amount_pesos !== next.amount_pesos;
  return changed ? prev.version + 1 : prev.version;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function buildOwnerSalesPath(params?: {
  from?: string;
  to?: string;
}): string {
  const qs = new URLSearchParams();
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  const query = qs.toString();
  return query ? `/api/owner/sales?${query}` : "/api/owner/sales";
}

export function buildOwnerUsagePath(params?: {
  from?: string;
  to?: string;
  pc_id?: string;
}): string {
  const qs = new URLSearchParams();
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  if (params?.pc_id) qs.set("pc_id", params.pc_id);
  const query = qs.toString();
  return query ? `/api/owner/usage?${query}` : "/api/owner/usage";
}

// --- Typed Owner Endpoint Responses ---

export interface OwnerLoginResponse {
  token: string;
  expires_at: string;
}

export interface OwnerPcsResponse {
  active_slot_count: number;
  max_active_pcs: number;
  pcs: PcDto[];
}

export interface OwnerLinkPcResponse {
  pc: {
    id: string;
    label: string;
    keypad_number: number | null;
  };
  offline_otp_secret: string;
  slot_warning?: {
    active_count: number;
    max_active_pcs: number;
    message: string;
  };
}

export interface OwnerOfflineSecretEntry {
  pc_id: string;
  label: string;
  offline_otp_secret: string;
}

export interface OwnerTransferResponse {
  session_id: string;
  remaining_seconds: number;
  source_was_offline: boolean;
}

export interface OwnerKickResponse {
  ok: true;
  ended: boolean;
  queued_lock_now: boolean;
}

export interface OwnerMaintenanceResponse {
  ok: true;
  changed: boolean;
  queuedLockNow: boolean;
}

export interface OwnerCommandResponse {
  command: {
    id: string;
    action: "restart" | "shutdown";
    status: string;
    created_at: string;
  };
}

export interface OwnerSalesResponse {
  total_pesos: number;
  count: number;
  entries: SalesEntryDto[];
}

export interface OwnerUsageResponse {
  total_seconds: number;
  entries: UsageEntryDto[];
}

export interface OwnerOfflineGrantsSyncResponse {
  synced_count: number;
  skipped_count: number;
}

export interface OwnerRealtimeTokenResponse {
  token: string;
  channel: string;
  expires_at: string;
}

export const ownerApi = {
  login: (
    body: { username: string; password: string },
    fetchImpl?: typeof fetch,
  ) =>
    ownerFetch<OwnerLoginResponse>("/api/owner/login", {
      method: "POST",
      body,
      fetchImpl,
    }),

  getShop: (ctx: OwnerRequestContext) =>
    ownerFetch<{ shop: ShopDto }>("/api/owner/shop", ctx),

  patchShop: (
    body: {
      name?: string;
      rate_presets?: RatePreset[];
      settings?: {
        grace_minutes?: number;
        low_time_alert_minutes?: number;
        low_time_ping_enabled?: boolean;
        wallpaper_url?: string | null;
      };
      recovery_password?: string;
    },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ shop: ShopDto }>("/api/owner/shop", {
      ...ctx,
      method: "PATCH",
      body,
    }),

  getPcs: (ctx: OwnerRequestContext) =>
    ownerFetch<OwnerPcsResponse>("/api/owner/pcs", ctx),

  linkPc: (
    body: {
      pair_code: string;
      label: string;
      keypad_number?: number | null;
    },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<OwnerLinkPcResponse>("/api/owner/pcs/link", {
      ...ctx,
      method: "POST",
      body,
    }),

  getOfflineSecrets: (ctx: OwnerRequestContext) =>
    ownerFetch<{ pcs: OwnerOfflineSecretEntry[] }>(
      "/api/owner/pcs/offline-secrets",
      ctx,
    ),

  patchPc: (
    pcId: string,
    body: { label?: string; keypad_number?: number | null },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ pc: { id: string; label: string; keypad_number: number | null } }>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}`,
      {
        ...ctx,
        method: "PATCH",
        body,
      },
    ),

  unlinkPc: (pcId: string, ctx: OwnerRequestContext) =>
    ownerFetch<{ ok: true }>(`/api/owner/pcs/${encodeURIComponent(pcId)}`, {
      ...ctx,
      method: "DELETE",
    }),

  grantPcTime: (
    pcId: string,
    body: {
      minutes: number;
      amount_pesos: number;
      preset_id?: string;
      preset_version?: number;
      preset_label?: string;
      idempotency_key?: string;
    },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ session: unknown }>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}/time`,
      {
        ...ctx,
        method: "POST",
        body,
      },
    ),

  pausePc: (pcId: string, paused: boolean, ctx: OwnerRequestContext) =>
    ownerFetch<{
      session: { id: string; status: string; remaining_seconds: number };
    }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/pause`, {
      ...ctx,
      method: "POST",
      body: { paused },
    }),

  kickPc: (pcId: string, ctx: OwnerRequestContext) =>
    ownerFetch<OwnerKickResponse>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}/kick`,
      {
        ...ctx,
        method: "POST",
      },
    ),

  transferPc: (pcId: string, toPcId: string, ctx: OwnerRequestContext) =>
    ownerFetch<OwnerTransferResponse>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}/transfer`,
      {
        ...ctx,
        method: "POST",
        body: { to_pc_id: toPcId },
      },
    ),

  setPcMaintenance: (
    pcId: string,
    enabled: boolean,
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<OwnerMaintenanceResponse>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}/maintenance`,
      {
        ...ctx,
        method: "POST",
        body: { enabled },
      },
    ),

  sendPcCommand: (
    pcId: string,
    action: "restart" | "shutdown",
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<OwnerCommandResponse>(
      `/api/owner/pcs/${encodeURIComponent(pcId)}/command`,
      {
        ...ctx,
        method: "POST",
        body: { action },
      },
    ),

  getAccounts: (ctx: OwnerRequestContext) =>
    ownerFetch<{ accounts: CustomerAccountDto[] }>("/api/owner/accounts", ctx),

  createAccount: (
    body: {
      username: string;
      pin: string;
      initial_minutes?: number;
      amount_pesos?: number;
      preset_snapshot?: Record<string, unknown>;
    },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ account: CustomerAccountDto }>("/api/owner/accounts", {
      ...ctx,
      method: "POST",
      body,
    }),

  topupAccount: (
    accountId: string,
    body: {
      minutes: number;
      amount_pesos: number;
      preset_snapshot?: Record<string, unknown>;
      idempotency_key?: string;
    },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ balance_seconds: number }>(
      `/api/owner/accounts/${encodeURIComponent(accountId)}/topup`,
      {
        ...ctx,
        method: "POST",
        body,
      },
    ),

  setAccountStatus: (
    accountId: string,
    body: { status: "active" | "banned"; ban_reason?: string | null },
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<{ account: CustomerAccountDto }>(
      `/api/owner/accounts/${encodeURIComponent(accountId)}/status`,
      {
        ...ctx,
        method: "PATCH",
        body,
      },
    ),

  getSales: (
    params: { from?: string; to?: string } | undefined,
    ctx: OwnerRequestContext,
  ) => ownerFetch<OwnerSalesResponse>(buildOwnerSalesPath(params), ctx),

  getUsage: (
    params: { from?: string; to?: string; pc_id?: string } | undefined,
    ctx: OwnerRequestContext,
  ) => ownerFetch<OwnerUsageResponse>(buildOwnerUsagePath(params), ctx),

  syncOfflineGrants: (
    grants: Array<{
      idempotency_key: string;
      pc_id: string;
      amount_pesos: number;
      minutes_granted: number;
      granted_at: string;
    }>,
    ctx: OwnerRequestContext,
  ) =>
    ownerFetch<OwnerOfflineGrantsSyncResponse>(
      "/api/owner/offline-grants/sync",
      {
        ...ctx,
        method: "POST",
        body: { grants },
      },
    ),

  mintRealtimeToken: (ctx: OwnerRequestContext) =>
    ownerFetch<OwnerRealtimeTokenResponse>("/api/owner/realtime/token", {
      ...ctx,
      method: "POST",
    }),
};
