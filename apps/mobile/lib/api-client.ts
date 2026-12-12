import type {
  ApiErrorCode,
  CustomerAccountDto,
  PcDto,
  PcSessionDto,
  RatePreset,
  SalesEntryDto,
  ShopDto,
  ShopSettings,
  UsageEntryDto,
} from "@pisolite/shared";
import { getDetectedApiUrl } from "./api-url";
import type { OfflinePcSecret } from "./offline-store";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | string;
  readonly meta?: Record<string, unknown>;
  readonly isTimeout: boolean;

  constructor(params: {
    status: number;
    code: ApiErrorCode | string;
    message: string;
    meta?: Record<string, unknown>;
    isTimeout?: boolean;
  }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.meta = params.meta;
    this.isTimeout = params.isTimeout ?? false;
  }
}

export type UnauthorizedHandler = () => void | Promise<void>;
export type AuthTokenProvider = () => string | null | Promise<string | null>;

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  skipUnauthorizedHandler?: boolean;
  token?: string | null;
}

export interface ApiClientConfig {
  baseUrl?: string | (() => string);
  getAuthToken?: AuthTokenProvider;
  onUnauthorized?: UnauthorizedHandler;
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
}

// ---------- Request / Response DTOs ----------

export interface OwnerLoginRequest {
  username: string;
  password: string;
}

export interface OwnerLoginResponse {
  token: string;
}

export interface RealtimeTokenResponse {
  token: string;
  channel: string;
  expires_at: string;
}

export interface GetShopResponse {
  shop: ShopDto;
}

export interface UpdateShopRequest {
  name?: string;
  rate_presets?: RatePreset[];
  settings?: Partial<ShopSettings>;
  recovery_password?: string;
}

export interface GetPcsResponse {
  active_slot_count: number;
  max_active_pcs: number;
  pcs: PcDto[];
}

export interface GetOfflineSecretsResponse {
  pcs: OfflinePcSecret[];
}

export interface LinkPcRequest {
  pair_code: string;
  label: string;
  keypad_number?: number | null;
}

export interface LinkPcResponse {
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

export interface UpdatePcRequest {
  label?: string;
  keypad_number?: number | null;
}

export interface AddTimeRequest {
  minutes: number;
  amount_pesos: number;
  preset_id?: string;
  preset_version?: number;
  preset_label?: string;
  idempotency_key?: string;
}

export interface AddTimeResponse {
  session: Pick<PcSessionDto, "id" | "status" | "remaining_seconds">;
}

export interface TransferPcResponse {
  ok?: boolean;
  source_was_offline?: boolean;
}

export interface OfflineGrantSyncItem {
  idempotency_key: string;
  pc_id: string;
  amount_pesos: number;
  minutes_granted: number;
  granted_at: string;
}

export interface SyncOfflineGrantsResponse {
  synced?: number;
  skipped?: number;
  ok?: boolean;
}

export interface GetSalesResponse {
  total_pesos: number;
  count: number;
  entries: SalesEntryDto[];
}

export interface GetUsageResponse {
  total_seconds: number;
  entries: UsageEntryDto[];
}

export interface GetAccountsResponse {
  accounts: CustomerAccountDto[];
}

export interface CreateAccountRequest {
  username: string;
  pin: string;
  initial_minutes?: number;
  amount_pesos?: number;
  preset_snapshot?: Record<string, unknown>;
}

export interface TopupAccountRequest {
  minutes: number;
  amount_pesos: number;
  preset_snapshot?: Record<string, unknown>;
  idempotency_key?: string;
}

export interface UpdateAccountStatusRequest {
  status: "active" | "banned";
  ban_reason?: string;
}

// ---------- Error Envelope Parsing ----------

export function parseApiErrorEnvelope(
  status: number,
  body: unknown,
  fallbackMessage?: string,
): ApiError {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (record.error && typeof record.error === "object" && !Array.isArray(record.error)) {
      const errObj = record.error as Record<string, unknown>;
      const code =
        typeof errObj.code === "string" && errObj.code ? errObj.code : `HTTP_${status}`;
      const message =
        typeof errObj.message === "string" && errObj.message
          ? errObj.message
          : fallbackMessage ?? `Request failed with status ${status}`;
      const meta =
        errObj.meta && typeof errObj.meta === "object" && !Array.isArray(errObj.meta)
          ? (errObj.meta as Record<string, unknown>)
          : undefined;
      return new ApiError({ status, code, message, meta });
    }

    const message =
      (typeof record.message === "string" && record.message) ||
      (typeof record.error === "string" && record.error) ||
      (typeof record.statusMessage === "string" && record.statusMessage) ||
      fallbackMessage ||
      `Request failed with status ${status}`;

    return new ApiError({
      status,
      code: `HTTP_${status}`,
      message,
    });
  }

  return new ApiError({
    status,
    code: `HTTP_${status}`,
    message: fallbackMessage ?? `Request failed with status ${status}`,
  });
}

function buildQueryString(params: Record<string, string | undefined>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
    }
  }
  return pairs.length > 0 ? `?${pairs.join("&")}` : "";
}

// ---------- Factory ----------

export function createOwnerApiClient(config: ApiClientConfig = {}) {
  let unauthorizedHandler: UnauthorizedHandler | null = config.onUnauthorized ?? null;
  let authTokenProvider: AuthTokenProvider | null = config.getAuthToken ?? null;
  let unauthorizedInFlight: Promise<void> | null = null;

  const defaultTimeoutMs = config.defaultTimeoutMs ?? 15_000;

  function resolveBaseUrl(): string {
    if (typeof config.baseUrl === "function") {
      return config.baseUrl().replace(/\/+$/, "");
    }
    if (typeof config.baseUrl === "string" && config.baseUrl) {
      return config.baseUrl.replace(/\/+$/, "");
    }
    return getDetectedApiUrl();
  }

  function triggerUnauthorizedSingleFlight(): Promise<void> {
    if (!unauthorizedHandler) {
      return Promise.resolve();
    }
    if (!unauthorizedInFlight) {
      unauthorizedInFlight = Promise.resolve()
        .then(() => unauthorizedHandler?.())
        .catch(() => undefined)
        .finally(() => {
          unauthorizedInFlight = null;
        });
    }
    return unauthorizedInFlight;
  }

  async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
    const fetchFn = config.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== "function") {
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Fetch implementation is not available",
      });
    }

    const token =
      options.token !== undefined
        ? options.token
        : authTokenProvider
          ? await authTokenProvider()
          : null;

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...options.headers,
    };

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const externalSignal = options.signal;
    const onExternalAbort = () => {
      controller.abort();
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort);
      }
    }

    const url = `${resolveBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`;

    let response: Response;
    try {
      response = await fetchFn(url, {
        method: options.method ?? "GET",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiError({
          status: 0,
          code: "TIMEOUT",
          message: `Request timed out after ${timeoutMs}ms`,
          isTimeout: true,
        });
      }
      if (externalSignal?.aborted) {
        throw new ApiError({
          status: 0,
          code: "ABORTED",
          message: "Request was aborted",
        });
      }
      const message = err instanceof Error ? err.message : "Network request failed";
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message,
      });
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }

    const text = await response.text();
    let parsedBody: unknown = null;
    if (text) {
      try {
        parsedBody = JSON.parse(text);
      } catch {
        parsedBody = null;
      }
    }

    if (!response.ok) {
      if (response.status === 401 && !options.skipUnauthorizedHandler) {
        await triggerUnauthorizedSingleFlight();
      }
      throw parseApiErrorEnvelope(response.status, parsedBody, response.statusText || undefined);
    }

    return parsedBody as T;
  }

  return {
    apiFetch,

    setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
      unauthorizedHandler = handler;
    },

    setAuthTokenProvider(provider: AuthTokenProvider | null): void {
      authTokenProvider = provider;
    },

    // Auth & Realtime
    login(body: OwnerLoginRequest): Promise<OwnerLoginResponse> {
      return apiFetch<OwnerLoginResponse>("/api/owner/login", {
        method: "POST",
        body,
        skipUnauthorizedHandler: true,
        token: null,
      });
    },

    getRealtimeToken(): Promise<RealtimeTokenResponse> {
      return apiFetch<RealtimeTokenResponse>("/api/owner/realtime/token", {
        method: "POST",
      });
    },

    // Shop & Settings
    getShop(): Promise<GetShopResponse> {
      return apiFetch<GetShopResponse>("/api/owner/shop");
    },

    updateShop(body: UpdateShopRequest): Promise<GetShopResponse> {
      return apiFetch<GetShopResponse>("/api/owner/shop", {
        method: "PATCH",
        body,
      });
    },

    // PC Management & QR Pairing
    getPcs(): Promise<GetPcsResponse> {
      return apiFetch<GetPcsResponse>("/api/owner/pcs");
    },

    getOfflineSecrets(): Promise<GetOfflineSecretsResponse> {
      return apiFetch<GetOfflineSecretsResponse>("/api/owner/pcs/offline-secrets");
    },

    linkPc(body: LinkPcRequest): Promise<LinkPcResponse> {
      return apiFetch<LinkPcResponse>("/api/owner/pcs/link", {
        method: "POST",
        body,
      });
    },

    updatePc(pcId: string, body: UpdatePcRequest): Promise<{ pc: PcDto }> {
      return apiFetch<{ pc: PcDto }>(`/api/owner/pcs/${encodeURIComponent(pcId)}`, {
        method: "PATCH",
        body,
      });
    },

    unlinkPc(pcId: string): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}`, {
        method: "DELETE",
      });
    },

    // Live PC Controls
    addTime(pcId: string, body: AddTimeRequest): Promise<AddTimeResponse> {
      return apiFetch<AddTimeResponse>(`/api/owner/pcs/${encodeURIComponent(pcId)}/time`, {
        method: "POST",
        body,
      });
    },

    pausePc(pcId: string, paused = true): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/pause`, {
        method: "POST",
        body: { paused },
      });
    },

    resumePc(pcId: string): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/pause`, {
        method: "POST",
        body: { paused: false },
      });
    },

    transferPc(pcId: string, toPcId: string): Promise<TransferPcResponse> {
      return apiFetch<TransferPcResponse>(`/api/owner/pcs/${encodeURIComponent(pcId)}/transfer`, {
        method: "POST",
        body: { to_pc_id: toPcId },
      });
    },

    kickPc(pcId: string): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/kick`, {
        method: "POST",
      });
    },

    setMaintenance(pcId: string, enabled: boolean): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/maintenance`, {
        method: "POST",
        body: { enabled },
      });
    },

    sendPowerCommand(pcId: string, action: "restart" | "shutdown"): Promise<{ ok: boolean }> {
      return apiFetch<{ ok: boolean }>(`/api/owner/pcs/${encodeURIComponent(pcId)}/command`, {
        method: "POST",
        body: { action },
      });
    },

    // Offline Sync, Sales & Usage (Time Logs)
    syncOfflineGrants(grants: OfflineGrantSyncItem[]): Promise<SyncOfflineGrantsResponse> {
      return apiFetch<SyncOfflineGrantsResponse>("/api/owner/offline-grants/sync", {
        method: "POST",
        body: { grants },
      });
    },

    getSales(params: { from?: string; to?: string } = {}): Promise<GetSalesResponse> {
      const qs = buildQueryString({ from: params.from, to: params.to });
      return apiFetch<GetSalesResponse>(`/api/owner/sales${qs}`);
    },

    getUsage(
      params: { from?: string; to?: string; pc_id?: string } = {},
    ): Promise<GetUsageResponse> {
      const qs = buildQueryString({
        from: params.from,
        to: params.to,
        pc_id: params.pc_id,
      });
      return apiFetch<GetUsageResponse>(`/api/owner/usage${qs}`);
    },

    getTimeLogs(
      params: { from?: string; to?: string; pc_id?: string } = {},
    ): Promise<GetUsageResponse> {
      const qs = buildQueryString({
        from: params.from,
        to: params.to,
        pc_id: params.pc_id,
      });
      return apiFetch<GetUsageResponse>(`/api/owner/usage${qs}`);
    },

    // Customer Accounts
    getAccounts(): Promise<GetAccountsResponse> {
      return apiFetch<GetAccountsResponse>("/api/owner/accounts");
    },

    createAccount(body: CreateAccountRequest): Promise<{ account: CustomerAccountDto }> {
      return apiFetch<{ account: CustomerAccountDto }>("/api/owner/accounts", {
        method: "POST",
        body,
      });
    },

    topupAccount(
      accountId: string,
      body: TopupAccountRequest,
    ): Promise<{ account: CustomerAccountDto }> {
      return apiFetch<{ account: CustomerAccountDto }>(
        `/api/owner/accounts/${encodeURIComponent(accountId)}/topup`,
        {
          method: "POST",
          body,
        },
      );
    },

    updateAccountStatus(
      accountId: string,
      body: UpdateAccountStatusRequest,
    ): Promise<{ account: CustomerAccountDto }> {
      return apiFetch<{ account: CustomerAccountDto }>(
        `/api/owner/accounts/${encodeURIComponent(accountId)}/status`,
        {
          method: "PATCH",
          body,
        },
      );
    },

    banAccount(accountId: string, banReason?: string): Promise<{ account: CustomerAccountDto }> {
      return apiFetch<{ account: CustomerAccountDto }>(
        `/api/owner/accounts/${encodeURIComponent(accountId)}/status`,
        {
          method: "PATCH",
          body: { status: "banned", ...(banReason ? { ban_reason: banReason } : {}) },
        },
      );
    },

    unbanAccount(accountId: string): Promise<{ account: CustomerAccountDto }> {
      return apiFetch<{ account: CustomerAccountDto }>(
        `/api/owner/accounts/${encodeURIComponent(accountId)}/status`,
        {
          method: "PATCH",
          body: { status: "active" },
        },
      );
    },
  };
}

export const ownerApi = createOwnerApiClient();
