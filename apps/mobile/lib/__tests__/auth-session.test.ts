import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTH_TOKEN_KEY,
  CACHED_SHOP_KEY,
  canAccessOfflineBypass,
  clearAuthSession,
  hydrateAuthSession,
  persistAuthLogin,
} from "../auth-session";
import { offlineGrantQueue, offlinePcSecretsStore } from "../offline-store";
import {
  getStorageItem,
  resetStorageMemoryCache,
  setStorageBackend,
  setStorageItem,
  type StorageBackend,
} from "../storage";

function createInMemoryBackend(): StorageBackend {
  const map = new Map<string, string>();
  return {
    async getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
    async deleteItem(key: string) {
      map.delete(key);
    },
  };
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

const SAMPLE_SECRET = {
  pc_id: "pc-01",
  label: "PC-01",
  offline_otp_secret: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
};

test("hydrateAuthSession returns unauthenticated with offline bypass disabled on fresh install", async () => {
  setStorageBackend(createInMemoryBackend());
  resetStorageMemoryCache();

  const res = await hydrateAuthSession(1_700_000_000_000);
  assert.equal(res.status, "unauthenticated");
  assert.equal(res.token, null);
  assert.equal(res.shop, null);
  assert.deepEqual(res.offlineSecrets, []);
  assert.equal(res.hasCachedOfflineSecret, false);
  assert.equal(canAccessOfflineBypass(res.hasCachedOfflineSecret), false);
});

test("persistAuthLogin + hydrateAuthSession restores authenticated session when JWT is valid", async () => {
  setStorageBackend(createInMemoryBackend());
  resetStorageMemoryCache();

  const nowMs = 1_700_000_000_000;
  const validToken = makeFakeJwt({ sub: "owner", exp: Math.floor(nowMs / 1000) + 3600 });

  await persistAuthLogin({
    token: validToken,
    shop: { id: "shop-1", name: "PisoLite Cybercafe" },
    offlineSecrets: [SAMPLE_SECRET],
  });

  const res = await hydrateAuthSession(nowMs);
  assert.equal(res.status, "authenticated");
  assert.equal(res.token, validToken);
  assert.equal(res.shop?.name, "PisoLite Cybercafe");
  assert.equal(res.offlineSecrets.length, 1);
  assert.equal(res.hasCachedOfflineSecret, true);
  assert.equal(canAccessOfflineBypass(res.hasCachedOfflineSecret), true);
});

test("hydrateAuthSession fails closed on expired JWT but preserves cached offline secrets for cold-launch bypass", async () => {
  setStorageBackend(createInMemoryBackend());
  resetStorageMemoryCache();

  const nowMs = 1_700_000_000_000;
  const expiredToken = makeFakeJwt({ sub: "owner", exp: Math.floor(nowMs / 1000) - 10 });

  await persistAuthLogin({
    token: expiredToken,
    shop: { name: "Offline Shop" },
    offlineSecrets: [SAMPLE_SECRET],
  });

  const res = await hydrateAuthSession(nowMs);
  assert.equal(res.status, "unauthenticated");
  assert.equal(res.token, null);
  assert.equal(await getStorageItem(AUTH_TOKEN_KEY), null);
  assert.equal(res.shop?.name, "Offline Shop");
  assert.equal(res.hasCachedOfflineSecret, true);
  assert.equal(res.offlineSecrets.length, 1);
  assert.equal(canAccessOfflineBypass(res.hasCachedOfflineSecret), true);
});

test("hydrateAuthSession fails closed on malformed JWT and clears it", async () => {
  setStorageBackend(createInMemoryBackend());
  resetStorageMemoryCache();

  await setStorageItem(AUTH_TOKEN_KEY, "not-a-valid-jwt");
  await setStorageItem(CACHED_SHOP_KEY, JSON.stringify({ name: "Shop" }));

  const res = await hydrateAuthSession(1_700_000_000_000);
  assert.equal(res.status, "unauthenticated");
  assert.equal(res.token, null);
  assert.equal(await getStorageItem(AUTH_TOKEN_KEY), null);
});

test("clearAuthSession removes JWT while preserving offline secrets and queued grants", async () => {
  setStorageBackend(createInMemoryBackend());
  resetStorageMemoryCache();

  const nowMs = 1_700_000_000_000;
  const validToken = makeFakeJwt({ sub: "owner", exp: Math.floor(nowMs / 1000) + 3600 });

  await persistAuthLogin({
    token: validToken,
    offlineSecrets: [SAMPLE_SECRET],
  });
  await offlineGrantQueue.enqueue({
    idempotency_key: "offline-pc-01-1",
    pc_id: "pc-01",
    amount_pesos: 20,
    minutes_granted: 60,
    granted_at: new Date(nowMs).toISOString(),
  });

  await clearAuthSession();

  assert.equal(await getStorageItem(AUTH_TOKEN_KEY), null);
  assert.equal((await offlinePcSecretsStore.getAll()).length, 1);
  assert.equal((await offlineGrantQueue.listUnsynced()).length, 1);
});
