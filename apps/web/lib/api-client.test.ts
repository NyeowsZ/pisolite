import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ApiClientError,
  formatDuration,
  formatPesos,
  ownerFetch,
} from "./api-client";

describe("api-client", () => {
  it("formats durations as HH:MM:SS and clamps negatives to 00:00:00", () => {
    assert.equal(formatDuration(0), "00:00:00");
    assert.equal(formatDuration(-50), "00:00:00");
    assert.equal(formatDuration(65), "00:01:05");
    assert.equal(formatDuration(3661), "01:01:01");
  });

  it("formats Philippine peso amounts with two decimals", () => {
    assert.equal(formatPesos(0), "₱0.00");
    assert.equal(formatPesos(20), "₱20.00");
    assert.equal(formatPesos(1250.5), "₱1,250.50");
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
