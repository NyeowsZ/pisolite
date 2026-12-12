import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  generateChallengeResponse,
  generateOfflineTotp,
  hexToBytes,
  verifyChallengeResponse,
  verifyOfflineTotp,
} from "./offline-otp";

interface InteropVector {
  name: string;
  secret_hex: string;
  unix_sec: number;
  challenge: string;
  expected_totp: string;
  expected_challenge_response: string;
}

const TEST_SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("offline-otp (pure-JS HMAC-SHA256)", () => {
  it("decodes 32-byte hex secret cleanly and rejects invalid hex", () => {
    const bytes = hexToBytes(TEST_SECRET);
    assert.equal(bytes.length, 32);
    assert.equal(bytes[0], 0x01);
    assert.equal(bytes[31], 0xef);

    assert.throws(() => hexToBytes("abc"), /Invalid hex secret/);
    assert.throws(() => hexToBytes("zzzz"), /Invalid hex secret/);
    assert.throws(() => hexToBytes(""), /Invalid hex secret/);
  });

  it("generates deterministic 6-digit TOTP codes and verifies ±4 min window", () => {
    const baseUnix = 1_700_000_000; // bucket = 28333333
    const code = generateOfflineTotp(TEST_SECRET, baseUnix);
    assert.match(code, /^\d{6}$/);

    // Same bucket
    assert.equal(verifyOfflineTotp(TEST_SECRET, code, baseUnix), true);
    // +4 minutes (still valid)
    assert.equal(verifyOfflineTotp(TEST_SECRET, code, baseUnix + 4 * 60), true);
    // -4 minutes (still valid)
    assert.equal(verifyOfflineTotp(TEST_SECRET, code, baseUnix - 4 * 60), true);
    // +5 minutes (outside ±4m window)
    assert.equal(verifyOfflineTotp(TEST_SECRET, code, baseUnix + 5 * 60), false);
    // -5 minutes (outside ±4m window)
    assert.equal(verifyOfflineTotp(TEST_SECRET, code, baseUnix - 5 * 60), false);
    // Wrong code
    assert.equal(verifyOfflineTotp(TEST_SECRET, "000000", baseUnix), code === "000000");
    // Malformed code
    assert.equal(verifyOfflineTotp(TEST_SECRET, "12345", baseUnix), false);
  });

  it("generates and verifies case-insensitive Challenge-Response codes", () => {
    const respUpper = generateChallengeResponse(TEST_SECRET, "A7K9");
    const respLower = generateChallengeResponse(TEST_SECRET, " a7k9 ");
    assert.match(respUpper, /^\d{6}$/);
    assert.equal(respUpper, respLower);

    assert.equal(verifyChallengeResponse(TEST_SECRET, "A7K9", respUpper), true);
    assert.equal(verifyChallengeResponse(TEST_SECRET, "a7k9", respUpper), true);
    assert.equal(verifyChallengeResponse(TEST_SECRET, "B7K9", respUpper), false);
    assert.equal(verifyChallengeResponse(TEST_SECRET, "", respUpper), false);
  });

  it("matches pinned cross-language JSON interop vectors", () => {
    const vectorPath = path.resolve(
      import.meta.dirname,
      "../test-vectors/offline-otp-vectors.json",
    );
    const vectors = JSON.parse(fs.readFileSync(vectorPath, "utf8")) as InteropVector[];
    assert.ok(vectors.length >= 3);
    for (const v of vectors) {
      assert.equal(
        generateOfflineTotp(v.secret_hex, v.unix_sec),
        v.expected_totp,
        `TOTP mismatch for ${v.name}`,
      );
      assert.equal(
        generateChallengeResponse(v.secret_hex, v.challenge),
        v.expected_challenge_response,
        `Challenge mismatch for ${v.name}`,
      );
    }
  });
});
