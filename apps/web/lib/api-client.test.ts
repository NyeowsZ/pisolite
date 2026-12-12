import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ApiClientError,
  buildOwnerSalesPath,
  buildOwnerUsagePath,
  formatDuration,
  formatMinutesReadable,
  formatPesos,
  formatRelativeTime,
  getManilaDateRange,
  isJwtExpired,
  nextRatePresetVersion,
  ownerApi,
  ownerFetch,
  suggestNextKeypadNumber,
} from "./api-client";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("api-client", () => {
  it("formats durations as HH:MM:SS and clamps negatives to 00:00:00", () => {
    assert.equal(formatDuration(0), "00:00:00");
    assert.equal(formatDuration(-50), "00:00:00");
    assert.equal(formatDuration(65), "00:01:05");
    assert.equal(formatDuration(3661), "01:01:01");
  });

  it("formats readable minutes for balances", () => {
    assert.equal(formatMinutesReadable(0), "0m");
    assert.equal(formatMinutesReadable(45), "45s");
    assert.equal(formatMinutesReadable(900), "15m");
    assert.equal(formatMinutesReadable(3600), "1h");
    assert.equal(formatMinutesReadable(5400), "1h 30m");
  });

  it("formats Philippine peso amounts with two decimals", () => {
    assert.equal(formatPesos(0), "₱0.00");
    assert.equal(formatPesos(20), "₱20.00");
    assert.equal(formatPesos(1250.5), "₱1,250.50");
  });

  it("formats relative times cleanly", () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    assert.equal(formatRelativeTime(null, now), "Never");
    assert.equal(formatRelativeTime(new Date(now - 2_000).toISOString(), now), "Just now");
    assert.equal(formatRelativeTime(new Date(now - 25_000).toISOString(), now), "25s ago");
    assert.equal(formatRelativeTime(new Date(now - 5 * 60_000).toISOString(), now), "5m ago");
    assert.equal(formatRelativeTime(new Date(now - 3 * 3600_000).toISOString(), now), "3h ago");
    assert.equal(formatRelativeTime(new Date(now - 2 * 86400_000).toISOString(), now), "2d ago");
  });

  it("computes Asia/Manila UTC+8 day boundaries accurately", () => {
    // 2026-06-15T18:00:00Z is 2026-06-16 02:00:00 Manila (UTC+8)
    const now = new Date("2026-06-15T18:00:00.000Z");
    const today = getManilaDateRange("today", now);
    assert.equal(today.from, "2026-06-15T16:00:00.000Z");
    assert.equal(today.to, "2026-06-16T15:59:59.999Z");

    const yesterday = getManilaDateRange("yesterday", now);
    assert.equal(yesterday.from, "2026-06-14T16:00:00.000Z");
    assert.equal(yesterday.to, "2026-06-15T15:59:59.999Z");

    const week = getManilaDateRange("7d", now);
    assert.equal(week.from, "2026-06-09T16:00:00.000Z");
    assert.equal(week.to, "2026-06-16T15:59:59.999Z");
  });

  it("inspects JWT expiration cleanly with skew handling", () => {
    const nowMs = Date.UTC(2026, 5, 1, 0, 0, 0);
    const valid = makeFakeJwt({ exp: Math.floor(nowMs / 1000) + 3600 });
    const nearExpiry = makeFakeJwt({ exp: Math.floor(nowMs / 1000) + 10 });
    const expired = makeFakeJwt({ exp: Math.floor(nowMs / 1000) - 5 });

    assert.equal(isJwtExpired(valid, 30, nowMs), false);
    assert.equal(isJwtExpired(nearExpiry, 30, nowMs), true);
    assert.equal(isJwtExpired(expired, 30, nowMs), true);
    assert.equal(isJwtExpired("not-a-jwt", 30, nowMs), true);
  });

  it("suggests next available keypad number and bumps preset version only on change", () => {
    assert.equal(suggestNextKeypadNumber([]), 1);
    assert.equal(
      suggestNextKeypadNumber([
        { keypad_number: 1 },
        { keypad_number: 2 },
        { keypad_number: 4 },
        { keypad_number: null },
      ]),
      3,
    );

    const base = { label: "₱20 / 1hr", minutes: 60, amount_pesos: 20, version: 2 };
    assert.equal(nextRatePresetVersion(undefined, base), 1);
    assert.equal(nextRatePresetVersion(base, { label: "₱20 / 1hr", minutes: 60, amount_pesos: 20 }), 2);
    assert.equal(nextRatePresetVersion(base, { label: "₱25 / 1hr", minutes: 60, amount_pesos: 25 }), 3);
  });

  it("builds sales and usage query URLs cleanly", () => {
    assert.equal(buildOwnerSalesPath(), "/api/owner/sales");
    assert.equal(
      buildOwnerSalesPath({ from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }),
      "/api/owner/sales?from=2026-01-01T00%3A00%3A00Z&to=2026-01-02T00%3A00%3A00Z",
    );
    assert.equal(
      buildOwnerUsagePath({ pc_id: "pc-123" }),
      "/api/owner/usage?pc_id=pc-123",
    );
  });

  it("sends Bearer token + JSON body and parses successful responses", async () => {
    let capturedHeaders: Record<string, string> = {};
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const res = await ownerFetch<{ ok: boolean }>("/api/owner/test", {
      token: "jwt-123",
      body: { a: 1 },
      fetchImpl: mockFetch,
    });
    assert.equal(res.ok, true);
    assert.equal(capturedHeaders["Authorization"], "Bearer jwt-123");
    assert.equal(capturedHeaders["Content-Type"], "application/json");
  });

  it("routes typed ownerApi calls to expected methods and paths", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const ctx = { token: "tok", fetchImpl: mockFetch };
    await ownerApi.patchPc("pc-1", { label: "VIP-1", keypad_number: 5 }, ctx);
    await ownerApi.unlinkPc("pc-1", ctx);
    await ownerApi.transferPc("pc-1", "pc-2", ctx);
    await ownerApi.sendPcCommand("pc-1", "shutdown", ctx);
    await ownerApi.syncOfflineGrants(
      [
        {
          idempotency_key: "k1",
          pc_id: "pc-1",
          amount_pesos: 20,
          minutes_granted: 60,
          granted_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      ctx,
    );

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        "PATCH /api/owner/pcs/pc-1",
        "DELETE /api/owner/pcs/pc-1",
        "POST /api/owner/pcs/pc-1/transfer",
        "POST /api/owner/pcs/pc-1/command",
        "POST /api/owner/offline-grants/sync",
      ],
    );
  });

  it("throws ApiClientError and invokes onUnauthorized on 401", async () => {
    let unauthorizedCalled = false;
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "UNAUTHORIZED",
            message: "Token expired",
          },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    await assert.rejects(
      () =>
        ownerFetch("/api/owner/shop", {
          token: "expired",
          onUnauthorized: () => {
            unauthorizedCalled = true;
          },
          fetchImpl: mockFetch,
        }),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 401 &&
        err.code === "UNAUTHORIZED" &&
        err.message === "Token expired",
    );
    assert.equal(unauthorizedCalled, true);
  });
});
