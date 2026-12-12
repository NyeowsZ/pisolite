import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeBase64UrlToUtf8, decodeJwtPayload, isJwtExpired } from "../jwt";

function toBase64Url(str: string): string {
  return Buffer.from(str, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function makeJwt(payload: unknown): string {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = toBase64Url(JSON.stringify(payload));
  return `${header}.${body}.signature`;
}

describe("jwt", () => {
  it("decodes base64url including UTF-8 characters and unpadded strings", () => {
    const sample = '{"shop":"PisoLite ₱20 — Café"}';
    const encoded = toBase64Url(sample);
    assert.equal(decodeBase64UrlToUtf8(encoded), sample);
  });

  it("decodes valid JWT payloads and returns null for malformed tokens", () => {
    const token = makeJwt({ sub: "shop-1", exp: 2_000_000_000 });
    assert.deepEqual(decodeJwtPayload(token), { sub: "shop-1", exp: 2_000_000_000 });

    assert.equal(decodeJwtPayload(null), null);
    assert.equal(decodeJwtPayload(undefined), null);
    assert.equal(decodeJwtPayload(""), null);
    assert.equal(decodeJwtPayload("not-a-jwt"), null);
    assert.equal(decodeJwtPayload("a.b"), null);
    assert.equal(decodeJwtPayload("a.!!!.c"), null);
    assert.equal(decodeJwtPayload(makeJwt(["not-an-object"])), null);
  });

  it("isJwtExpired enforces skewSec and fails closed on edge cases", () => {
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    // 31 seconds left with 30s skew -> NOT expired
    assert.equal(isJwtExpired(makeJwt({ exp: nowSec + 31 }), 30, nowMs), false);

    // Exactly 30 seconds left with 30s skew -> expired (boundary)
    assert.equal(isJwtExpired(makeJwt({ exp: nowSec + 30 }), 30, nowMs), true);

    // 10 seconds left with 30s skew -> expired
    assert.equal(isJwtExpired(makeJwt({ exp: nowSec + 10 }), 30, nowMs), true);

    // Already in the past -> expired
    assert.equal(isJwtExpired(makeJwt({ exp: nowSec - 5 }), 0, nowMs), true);

    // Fail-closed cases: missing exp, non-numeric exp, malformed token
    assert.equal(isJwtExpired(makeJwt({ sub: "shop-1" }), 30, nowMs), true);
    assert.equal(isJwtExpired(makeJwt({ exp: "9999999999" }), 30, nowMs), true);
    assert.equal(isJwtExpired("broken.token", 30, nowMs), true);
    assert.equal(isJwtExpired(null, 30, nowMs), true);
  });
});
