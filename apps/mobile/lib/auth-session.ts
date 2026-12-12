import type { RatePreset } from "@pisolite/shared";
import { isJwtExpired } from "./jwt";
import { offlinePcSecretsStore, type OfflinePcSecret } from "./offline-store";
import {
  deleteStorageItem,
  getStorageItem,
  readJsonItem,
  setStorageItem,
} from "./storage";

export const AUTH_TOKEN_KEY = "pisolite.owner_auth_token.v1";
export const CACHED_SHOP_KEY = "pisolite.cached_shop.v1";

export type AuthStatus = "booting" | "unauthenticated" | "authenticated";

export interface CachedShopInfo {
  id?: string;
  name: string;
  rate_presets?: RatePreset[];
}

export interface BootSessionResult {
  status: "unauthenticated" | "authenticated";
  token: string | null;
  shop: CachedShopInfo | null;
  offlineSecrets: OfflinePcSecret[];
  hasCachedOfflineSecret: boolean;
}

/**
 * Pure cold-boot session hydration.
 * - Reads stored JWT, cached shop info, and cached per-PC offline_otp_secret list in parallel.
 * - Fails closed via pure-JS isJwtExpired(token, 30, nowMs).
 * - Preserves offlineSecrets even when JWT is missing/expired so Offline Cold-Launch Bypass works.
 */
export async function hydrateAuthSession(
  nowMs: number = Date.now(),
): Promise<BootSessionResult> {
  const [storedToken, cachedShop, offlineSecrets] = await Promise.all([
    getStorageItem(AUTH_TOKEN_KEY),
    readJsonItem<CachedShopInfo | null>(CACHED_SHOP_KEY, null),
    offlinePcSecretsStore.getAll(),
  ]);

  const hasCachedOfflineSecret = offlineSecrets.length > 0;

  if (!storedToken || isJwtExpired(storedToken, 30, nowMs)) {
    if (storedToken) {
      await deleteStorageItem(AUTH_TOKEN_KEY);
    }
    return {
      status: "unauthenticated",
      token: null,
      shop: cachedShop,
      offlineSecrets,
      hasCachedOfflineSecret,
    };
  }

  return {
    status: "authenticated",
    token: storedToken,
    shop: cachedShop,
    offlineSecrets,
    hasCachedOfflineSecret,
  };
}

export interface PersistAuthLoginParams {
  token: string;
  shop?: CachedShopInfo | null;
  offlineSecrets?: OfflinePcSecret[];
}

/**
 * Persists the owner JWT and optionally updates cached shop info & per-PC offline secrets.
 */
export async function persistAuthLogin(
  params: PersistAuthLoginParams,
): Promise<OfflinePcSecret[]> {
  await setStorageItem(AUTH_TOKEN_KEY, params.token);

  if (params.shop) {
    await setStorageItem(CACHED_SHOP_KEY, JSON.stringify(params.shop));
  }

  if (params.offlineSecrets && params.offlineSecrets.length > 0) {
    return offlinePcSecretsStore.upsertMany(params.offlineSecrets);
  }

  return offlinePcSecretsStore.getAll();
}

/**
 * Clears ONLY the owner auth token.
 * Intentionally preserves offlinePcSecretsStore and offlineGrantQueue so
 * Offline Cold-Launch Bypass and unsynced cash grants survive 401s and logout.
 */
export async function clearAuthSession(): Promise<void> {
  await deleteStorageItem(AUTH_TOKEN_KEY);
}

/**
 * Returns whether the user can enter the Pure-Offline Code Generator without auth.
 */
export function canAccessOfflineBypass(hasCachedOfflineSecret: boolean): boolean {
  return hasCachedOfflineSecret;
}
