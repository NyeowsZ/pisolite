import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError, createOwnerApiClient, parseApiErrorEnvelope } from "../api-client";

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function createMockFetch(
  handler: (req: CapturedRequest, init?: RequestInit) => Promise<Response> | Response,
) {
  const calls: CapturedRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const captured: CapturedRequest = { url, method, headers, body };
    calls.push(captured);
    return handler(captured, init);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("api-client", () => {
  it("parses standard PisoLite error envelopes and fallback formats", () => {
    const standard = parseApiErrorEnvelope(403, {
      error: {
        code: "SLOT_CAP_REACHED",
        message: "Active PC limit reached",
        meta: { active_count: 5, max_active_pcs: 5 },
      },
    });
    assert.equal(standard.status, 403);
    assert.equal(standard.code, "SLOT_CAP_REACHED");
    assert.equal(standard.message, "Active PC limit reached");
    assert.deepEqual(standard.meta, { active_count: 5, max_active_pcs: 5 });

    const flatMsg = parseApiErrorEnvelope(400, { message: "Bad input" });
    assert.equal(flatMsg.code, "HTTP_400");
    assert.equal(flatMsg.message, "Bad input");

    const plain = parseApiErrorEnvelope(502, null, "Bad Gateway");
    assert.equal(plain.code, "HTTP_502");
    assert.equal(plain.message, "Bad Gateway");
  });

  it("routes all /api/owner/* endpoints with correct method, path, auth header, and body", async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({ ok: true }));
    const client = createOwnerApiClient({
      baseUrl: "http://192.168.1.10:3000/",
      getAuthToken: () => "owner-jwt-123",
      fetchImpl,
    });

    await client.login({ username: "owner", password: "secret" });
    await client.getRealtimeToken();
    await client.getShop();
    await client.updateShop({ name: "My Shop" });
    await client.getPcs();
    await client.getOfflineSecrets();
    await client.linkPc({ pair_code: "ABCD1234", label: "PC-01" });
    await client.updatePc("pc-1", { label: "PC-01A" });
    await client.unlinkPc("pc-1");
    await client.addTime("pc-1", { minutes: 60, amount_pesos: 20 });
    await client.pausePc("pc-1", true);
    await client.resumePc("pc-1");
    await client.transferPc("pc-1", "pc-2");
    await client.kickPc("pc-1");
    await client.setMaintenance("pc-1", true);
    await client.sendPowerCommand("pc-1", "restart");
    await client.syncOfflineGrants([
      {
        idempotency_key: "k1",
        pc_id: "pc-1",
        amount_pesos: 20,
        minutes_granted: 60,
        granted_at: "2026-01-01T00:00:00Z",
      },
    ]);
    await client.getSales({ from: "2026-01-01", to: "2026-01-02" });
    await client.getTimeLogs({ pc_id: "pc-1" });
    await client.getAccounts();
    await client.createAccount({ username: "juan", pin: "1234" });
    await client.topupAccount("acc-1", { minutes: 30, amount_pesos: 10 });
    await client.banAccount("acc-1", "Unpaid");
    await client.unbanAccount("acc-1");

    // Login should NOT send Authorization header
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://192.168.1.10:3000/api/owner/login");
    assert.equal(calls[0]?.headers.Authorization, undefined);

    // Authenticated endpoints send Bearer token
    assert.equal(calls[1]?.url, "http://192.168.1.10:3000/api/owner/realtime/token");
    assert.equal(calls[1]?.headers.Authorization, "Bearer owner-jwt-123");

    const routes = calls.map((c) => `${c.method} ${c.url.replace("http://192.168.1.10:3000", "")}`);
    assert.deepEqual(routes, [
      "POST /api/owner/login",
      "POST /api/owner/realtime/token",
      "GET /api/owner/shop",
      "PATCH /api/owner/shop",
      "GET /api/owner/pcs",
      "GET /api/owner/pcs/offline-secrets",
      "POST /api/owner/pcs/link",
      "PATCH /api/owner/pcs/pc-1",
      "DELETE /api/owner/pcs/pc-1",
      "POST /api/owner/pcs/pc-1/time",
      "POST /api/owner/pcs/pc-1/pause",
      "POST /api/owner/pcs/pc-1/pause",
      "POST /api/owner/pcs/pc-1/transfer",
      "POST /api/owner/pcs/pc-1/kick",
      "POST /api/owner/pcs/pc-1/maintenance",
      "POST /api/owner/pcs/pc-1/command",
      "POST /api/owner/offline-grants/sync",
      "GET /api/owner/sales?from=2026-01-01&to=2026-01-02",
      "GET /api/owner/usage?pc_id=pc-1",
      "GET /api/owner/accounts",
      "POST /api/owner/accounts",
      "POST /api/owner/accounts/acc-1/topup",
      "PATCH /api/owner/accounts/acc-1/status",
      "PATCH /api/owner/accounts/acc-1/status",
    ]);

    assert.deepEqual(calls[10]?.body, { paused: true });
    assert.deepEqual(calls[11]?.body, { paused: false });
    assert.deepEqual(calls[22]?.body, { status: "banned", ban_reason: "Unpaid" });
    assert.deepEqual(calls[23]?.body, { status: "active" });
  });

  it("deduplicates concurrent 401 responses via single-flight unauthorized handler", async () => {
    let handlerCalls = 0;
    const { fetchImpl } = createMockFetch(() =>
      jsonResponse({ error: { code: "UNAUTHORIZED", message: "Expired token" } }, 401),
    );

    const client = createOwnerApiClient({
      baseUrl: "http://localhost:3000",
      getAuthToken: () => "expired-token",
      fetchImpl,
      onUnauthorized: async () => {
        handlerCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
      },
    });

    const results = await Promise.allSettled([
      client.getShop(),
      client.getPcs(),
      client.getAccounts(),
      client.getSales(),
      client.getTimeLogs(),
    ]);

    assert.equal(handlerCalls, 1);
    for (const res of results) {
      assert.equal(res.status, "rejected");
      assert.ok(res.reason instanceof ApiError);
      assert.equal(res.reason.status, 401);
      assert.equal(res.reason.code, "UNAUTHORIZED");
    }

    // After the in-flight handler settles, a subsequent 401 triggers it again
    await assert.rejects(() => client.getShop(), ApiError);
    assert.equal(handlerCalls, 2);
  });

  it("skips unauthorized handler on login 401", async () => {
    let handlerCalls = 0;
    const { fetchImpl } = createMockFetch(() =>
      jsonResponse({ error: { code: "UNAUTHORIZED", message: "Invalid credentials" } }, 401),
    );

    const client = createOwnerApiClient({
      baseUrl: "http://localhost:3000",
      fetchImpl,
      onUnauthorized: () => {
        handlerCalls += 1;
      },
    });

    await assert.rejects(
      () => client.login({ username: "owner", password: "wrong" }),
      (err: unknown) => err instanceof ApiError && err.code === "UNAUTHORIZED",
    );
    assert.equal(handlerCalls, 0);
  });

  it("distinguishes timeout aborts from external caller aborts", async () => {
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    const client = createOwnerApiClient({
      baseUrl: "http://localhost:3000",
      fetchImpl: hangingFetch,
      defaultTimeoutMs: 25,
    });

    await assert.rejects(
      () => client.apiFetch("/api/owner/shop"),
      (err: unknown) => err instanceof ApiError && err.code === "TIMEOUT" && err.isTimeout === true,
    );

    const externalController = new AbortController();
    setTimeout(() => externalController.abort(), 5);

    await assert.rejects(
      () =>
        client.apiFetch("/api/owner/shop", {
          timeoutMs: 5000,
          signal: externalController.signal,
        }),
      (err: unknown) =>
        err instanceof ApiError && err.code === "ABORTED" && err.isTimeout === false,
    );
  });
});
