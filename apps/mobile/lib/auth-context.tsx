import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ownerApi } from "./api-client";
import {
  clearAuthSession,
  hydrateAuthSession,
  persistAuthLogin,
  type AuthStatus,
  type CachedShopInfo,
} from "./auth-session";
import { offlinePcSecretsStore, type OfflinePcSecret } from "./offline-store";

export interface AuthContextValue {
  status: AuthStatus;
  token: string | null;
  shop: CachedShopInfo | null;
  offlineSecrets: OfflinePcSecret[];
  hasCachedOfflineSecret: boolean;
  sessionExpiredNotice: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshOfflineSecrets: () => Promise<OfflinePcSecret[]>;
  clearSessionExpiredNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("booting");
  const [token, setToken] = useState<string | null>(null);
  const [shop, setShop] = useState<CachedShopInfo | null>(null);
  const [offlineSecrets, setOfflineSecrets] = useState<OfflinePcSecret[]>([]);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);
  const isHandlingUnauthorizedRef = useRef(false);

  const handleUnauthorized = useCallback(async () => {
    if (isHandlingUnauthorizedRef.current) {
      return;
    }
    isHandlingUnauthorizedRef.current = true;
    try {
      tokenRef.current = null;
      await clearAuthSession();
      setToken(null);
      setStatus("unauthenticated");
      setSessionExpiredNotice("Your session expired. Sign in again or use Offline Mode.");
    } finally {
      isHandlingUnauthorizedRef.current = false;
    }
  }, []);

  useEffect(() => {
    ownerApi.setAuthTokenProvider(() => tokenRef.current);
    ownerApi.setUnauthorizedHandler(handleUnauthorized);

    let cancelled = false;
    void hydrateAuthSession().then((result) => {
      if (cancelled) return;
      tokenRef.current = result.token;
      setToken(result.token);
      setShop(result.shop);
      setOfflineSecrets(result.offlineSecrets);
      setStatus(result.status);
    });

    return () => {
      cancelled = true;
      ownerApi.setAuthTokenProvider(null);
      ownerApi.setUnauthorizedHandler(null);
    };
  }, [handleUnauthorized]);

  const login = useCallback(async (username: string, password: string) => {
    const trimmedUsername = username.trim();
    const res = await ownerApi.login({
      username: trimmedUsername,
      password,
    });

    tokenRef.current = res.token;

    // Best-effort fetch of shop info and per-PC offline OTP secrets right after login
    const [shopResult, secretsResult] = await Promise.allSettled([
      ownerApi.getShop(),
      ownerApi.getOfflineSecrets(),
    ]);

    const nextShop: CachedShopInfo | null =
      shopResult.status === "fulfilled"
        ? {
            id: shopResult.value.shop.id,
            name: shopResult.value.shop.name,
            rate_presets: shopResult.value.shop.rate_presets,
          }
        : null;

    const fetchedSecrets =
      secretsResult.status === "fulfilled" ? secretsResult.value.pcs : undefined;

    const mergedSecrets = await persistAuthLogin({
      token: res.token,
      shop: nextShop,
      offlineSecrets: fetchedSecrets,
    });

    setToken(res.token);
    if (nextShop) {
      setShop(nextShop);
    }
    setOfflineSecrets(mergedSecrets);
    setSessionExpiredNotice(null);
    setStatus("authenticated");
  }, []);

  const logout = useCallback(async () => {
    tokenRef.current = null;
    await clearAuthSession();
    setToken(null);
    setSessionExpiredNotice(null);
    setStatus("unauthenticated");
  }, []);

  const refreshOfflineSecrets = useCallback(async (): Promise<OfflinePcSecret[]> => {
    const cached = await offlinePcSecretsStore.getAll();
    setOfflineSecrets(cached);
    return cached;
  }, []);

  const clearSessionExpiredNotice = useCallback(() => {
    setSessionExpiredNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      token,
      shop,
      offlineSecrets,
      hasCachedOfflineSecret: offlineSecrets.length > 0,
      sessionExpiredNotice,
      login,
      logout,
      refreshOfflineSecrets,
      clearSessionExpiredNotice,
    }),
    [
      status,
      token,
      shop,
      offlineSecrets,
      sessionExpiredNotice,
      login,
      logout,
      refreshOfflineSecrets,
      clearSessionExpiredNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
