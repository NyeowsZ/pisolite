import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { jwtVerify } from "jose";
import { CHALLENGE_ALPHABET } from "@pisolite/shared";
import {
  constantTimeEqualStr,
  decryptSecret,
  encryptSecret,
  generatePairCode,
  hashPassword,
  randomHex,
  sha256Hex,
  verifyPassword,
} from "./crypto";
import {
  isRealtimeEnabled,
  mintOwnerRealtimeToken,
  mintPcSignalToken,
  signOwnerJwt,
  verifyOwnerJwt,
} from "./jwt";
import { broadcastOwnerSignal } from "./realtime";

process.env.SERVER_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.OWNER_JWT_SECRET = "test-owner-jwt-secret-at-least-32-chars";
process.env.SUPABASE_JWT_SECRET = "test-supabase-jwt-secret-at-least-32-chars";

describe("crypto", () => {
  it("encrypts and decrypts secrets with AES-256-GCM and rejects tampering", () => {
    const plain = "my-super-secret-offline-otp-key";
    const enc = encryptSecret(plain);
    assert.notEqual(enc, plain);
    assert.equal(decryptSecret(enc), plain);

    const parts = enc.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -2)}ff`;
    assert.throws(() => decryptSecret(tampered));
    assert.throws(() => decryptSecret("invalid-format"));
  });

  it("hashes passwords with bcryptjs and verifies them", async () => {
    const hash = await hashPassword("123456");
    assert.equal(await verifyPassword("123456", hash), true);
    assert.equal(await verifyPassword("000000", hash), false);
  });

  it("generates unambiguous pair codes, sha256 hex, and constant-time equality", () => {
    const code = generatePairCode(8);
    assert.equal(code.length, 8);
    for (const ch of code) {
      assert.ok(CHALLENGE_ALPHABET.includes(ch));
    }
    assert.equal(sha256Hex("abc").length, 64);
    assert.equal(randomHex(16).length, 32);
    assert.equal(constantTimeEqualStr("secret", "secret"), true);
    assert.equal(constantTimeEqualStr("secret", "secre2"), false);
    assert.equal(constantTimeEqualStr("short", "longer"), false);
  });
});

describe("jwt & realtime feature gate", () => {
  it("signs and verifies Owner JWTs", async () => {
    const { token } = await signOwnerJwt("shop-123");
    const claims = await verifyOwnerJwt(token);
    assert.deepEqual(claims, { shop_id: "shop-123", role: "owner" });
  });

  it("mints PC signal_readonly and Owner Broadcast JWTs with exact Supabase claims", async () => {
    const secret = new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET!);

    const pcTok = await mintPcSignalToken("pc-001");
    const pcVerified = await jwtVerify(pcTok.token, secret);
    assert.equal(pcVerified.payload.role, "authenticated");
    assert.equal(pcVerified.payload.aud, "authenticated");
    assert.equal(pcVerified.payload.sub, "pc-001");
    assert.equal(pcVerified.payload.pc_id, "pc-001");
    assert.equal(pcVerified.payload.scope, "signal_readonly");

    const ownerTok = await mintOwnerRealtimeToken("shop-001");
    assert.equal(ownerTok.channel, "shop:shop-001");
    const ownerVerified = await jwtVerify(ownerTok.token, secret);
    assert.equal(ownerVerified.payload.role, "authenticated");
    assert.equal(ownerVerified.payload.user_role, "OWNER");
    assert.equal(ownerVerified.payload.shop_id, "shop-001");
  });

  it("enforces 4-variable REALTIME_ENABLED feature gate and non-fatal broadcast false", async () => {
    const prev = process.env.REALTIME_ENABLED;
    process.env.REALTIME_ENABLED = "false";
    assert.equal(isRealtimeEnabled(), false);
    const sent = await broadcastOwnerSignal("shop-001", { event: "pc_updated" });
    assert.equal(sent, false);
    process.env.REALTIME_ENABLED = prev;
  });
});
