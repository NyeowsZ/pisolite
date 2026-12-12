import type { ApiErrorEnvelope } from "@pisolite/shared";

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

export function formatPesos(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
