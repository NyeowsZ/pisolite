import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import {
  focusManager,
  QueryClient,
  useQueryClient,
  type Query,
} from "@tanstack/react-query";
import type { OwnerRealtimeEventType } from "@pisolite/shared";
import { ApiError, ownerApi } from "./api-client";
import {
  mapRealtimeEventsToDomains,
  ownerQueryKeys,
  type OwnerQueryDomain,
} from "./query-keys";
import {
  RealtimeSignalClient,
  type RealtimeClientStatus,
  type RealtimeStatusSnapshot,
} from "./realtime-client";

export const ADAPTIVE_POLL_ERROR_BACKOFF_MS = 15_000;

/**
 * Returns `false` while Realtime is actively subscribed (zero idle polling),
 * and falls back to adaptive polling with >=15s error backoff when disconnected or 503.
 */
export function resolveAdaptiveRefetchInterval(
  isRealtimeSubscribed: boolean,
  baseMs: number,
): false | ((query: { state: { status: string } }) => number) {
  if (isRealtimeSubscribed) return false;
  return (query: { state: { status: string } }) =>
    query.state.status === "error"
      ? Math.max(baseMs, ADAPTIVE_POLL_ERROR_BACKOFF_MS)
      : baseMs;
}

/**
 * Creates a TanStack Query v5 QueryClient configured with the 4xx no-retry rule
 * and sensible mobile defaults.
 */
export function createOwnerQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
            return false;
          }
          return failureCount < 1;
        },
      },
    },
  });
}

/**
 * Bridges React Native AppState transitions to TanStack Query's focusManager.
 * Call once in the root layout and invoke the returned cleanup on unmount.
 */
export function setupQueryFocusManager(): () => void {
  const subscription = AppState.addEventListener("change", (status: AppStateStatus) => {
    focusManager.setFocused(status === "active");
  });
  return () => subscription.remove();
}

export interface UseOwnerRealtimeOptions {
  isAuthenticated: boolean;
  authToken: string | null;
  apiClient?: Pick<typeof ownerApi, "getRealtimeToken">;
  onUnauthorized?: () => void;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

export interface UseOwnerRealtimeResult {
  status: RealtimeClientStatus;
  isRealtimeSubscribed: boolean;
  channel: string | null;
  reason: string | null;
  reconnect: () => void;
}

function invalidateDomains(
  queryClient: QueryClient,
  domains: ReadonlyArray<OwnerQueryDomain>,
): void {
  for (const domain of domains) {
    if (domain === "pcs") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.pcs() });
    } else if (domain === "time-logs") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.timeLogs() });
    } else if (domain === "accounts") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.accounts() });
    } else if (domain === "shop") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.shop() });
    } else if (domain === "sales") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.sales() });
    } else if (domain === "offline-secrets") {
      void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.offlineSecrets() });
    }
  }
}

/**
 * Wires `RealtimeSignalClient` to React Native `AppState` (foreground-only WS)
 * and TanStack Query v5 cache invalidation.
 */
export function useOwnerRealtime(
  options: UseOwnerRealtimeOptions,
): UseOwnerRealtimeResult {
  const queryClient = useQueryClient();
  const [snapshot, setSnapshot] = useState<RealtimeStatusSnapshot>({
    status: "idle",
    channel: null,
    expiresAt: null,
    reason: null,
  });

  const authTokenRef = useRef<string | null>(options.authToken);
  authTokenRef.current = options.authToken;

  const isAuthenticatedRef = useRef<boolean>(options.isAuthenticated);
  isAuthenticatedRef.current = options.isAuthenticated;

  const apiClientRef = useRef(options.apiClient ?? ownerApi);
  apiClientRef.current = options.apiClient ?? ownerApi;

  const onUnauthorizedRef = useRef(options.onUnauthorized);
  onUnauthorizedRef.current = options.onUnauthorized;

  const clientRef = useRef<RealtimeSignalClient | null>(null);

  useEffect(() => {
    const client = new RealtimeSignalClient({
      supabaseUrl: options.supabaseUrl,
      supabaseAnonKey: options.supabaseAnonKey,
      getAuthToken: () => authTokenRef.current,
      mintRealtimeToken: () => apiClientRef.current.getRealtimeToken(),
      onUnauthorized: () => onUnauthorizedRef.current?.(),
      onSignals: (events: OwnerRealtimeEventType[]) => {
        const domains = mapRealtimeEventsToDomains(events);
        invalidateDomains(queryClient, domains);
      },
      onSubscribed: ({ isRejoin }) => {
        if (isRejoin) {
          void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.all });
        }
      },
      onStatusChange: (next) => {
        setSnapshot(next);
      },
    });

    clientRef.current = client;

    if (isAuthenticatedRef.current && authTokenRef.current) {
      client.start();
    }

    return () => {
      client.stopAndResetSession();
      clientRef.current = null;
    };
  }, [queryClient, options.supabaseUrl, options.supabaseAnonKey]);

  // Auth lifecycle effect
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;

    if (options.isAuthenticated && options.authToken) {
      client.start();
    } else {
      client.stopAndResetSession();
    }
  }, [options.isAuthenticated, options.authToken]);

  // AppState foreground-only WebSocket lifecycle
  useEffect(() => {
    let previousState: AppStateStatus = (AppState.currentState as AppStateStatus) ?? "unknown";

    const subscription = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      const client = clientRef.current;
      if (!client) {
        previousState = nextState;
        return;
      }

      if (nextState === "background" || nextState === "inactive") {
        if (previousState === "active") {
          client.handleBackground();
        }
      } else if (nextState === "active" && previousState !== "active") {
        if (isAuthenticatedRef.current && authTokenRef.current) {
          client.handleForegroundResume();
          void queryClient.invalidateQueries({ queryKey: ownerQueryKeys.all });
        }
      }

      previousState = nextState;
    });

    return () => {
      subscription.remove();
    };
  }, [queryClient]);

  const reconnect = useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    if (isAuthenticatedRef.current && authTokenRef.current) {
      client.handleForegroundResume();
    }
  }, []);

  return {
    status: snapshot.status,
    isRealtimeSubscribed: snapshot.status === "subscribed",
    channel: snapshot.channel,
    reason: snapshot.reason,
    reconnect,
  };
}
