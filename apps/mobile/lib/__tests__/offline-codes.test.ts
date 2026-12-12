import assert from "node:assert/strict";
import test from "node:test";
import {
  generateChallengeResponse,
  generateOfflineTotp,
  verifyChallengeResponse,
  verifyOfflineTotp,
} from "@pisolite/shared";
import {
  TOTP_PERIOD_SECONDS,
  computeOfflineChallengeResponse,
  createOfflineGrantDraft,
  formatSixDigitCode,
  getTotpSnapshot,
  normalizeChallengeInput,
  validateChallengeCode,
} from "../offline-codes";

const TEST_SECRET_HEX =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("getTotpSnapshot matches @pisolite/shared generateOfflineTotp and computes wall-clock window", () => {
  const nowMs = 1_700_000_025_000; // unixSec = 1700000025; 1700000025 % 60 = 45 -> 15s remaining
  const unixSec = Math.floor(nowMs / 1000);
  const expectedCode = generateOfflineTotp(TEST_SECRET_HEX, unixSec);

  const snap = getTotpSnapshot(TEST_SECRET_HEX, nowMs);

  assert.equal(snap.code, expectedCode);
  assert.match(snap.code, /^\d{6}$/);
  assert.equal(snap.periodSeconds, TOTP_PERIOD_SECONDS);
  assert.equal(snap.bucket, Math.floor(unixSec / 60));
  assert.equal(snap.secondsRemaining, 60 - (unixSec % 60));
  assert.equal(snap.expiresAtMs, (snap.bucket + 1) * 60_000);
  assert.equal(verifyOfflineTotp(TEST_SECRET_HEX, snap.code, unixSec), true);
});

test("getTotpSnapshot is deterministic within the same bucket and rolls over at boundary", () => {
  const bucketStartMs = 1_700_000_040_000; // divisible by 60_000
  const startSnap = getTotpSnapshot(TEST_SECRET_HEX, bucketStartMs);
  const endOfBucketSnap = getTotpSnapshot(TEST_SECRET_HEX, bucketStartMs + 59_999);
  const nextBucketSnap = getTotpSnapshot(TEST_SECRET_HEX, bucketStartMs + 60_000);

  assert.equal(startSnap.secondsRemaining, 60);
  assert.equal(endOfBucketSnap.secondsRemaining, 1);
  assert.equal(startSnap.code, endOfBucketSnap.code);
  assert.equal(nextBucketSnap.bucket, startSnap.bucket + 1);
  assert.equal(nextBucketSnap.secondsRemaining, 60);
});

test("getTotpSnapshot rejects invalid timestamps, periods, and hex secrets", () => {
  assert.throws(() => getTotpSnapshot(TEST_SECRET_HEX, -1), /Invalid timestamp/);
  assert.throws(() => getTotpSnapshot(TEST_SECRET_HEX, Number.NaN), /Invalid timestamp/);
  assert.throws(() => getTotpSnapshot(TEST_SECRET_HEX, 1000, 0), /Invalid TOTP period/);
  assert.throws(() => getTotpSnapshot("not-hex", 1_700_000_000_000), /Invalid hex secret/);
});

test("formatSixDigitCode inserts space between 3-digit groups", () => {
  assert.equal(formatSixDigitCode("123456"), "123 456");
  assert.equal(formatSixDigitCode(" 007 890 "), "007 890");
  assert.equal(formatSixDigitCode("1234"), "1234");
});

test("normalizeChallengeInput and validateChallengeCode handle whitespace, case, and invalid inputs", () => {
  assert.equal(normalizeChallengeInput(" 7k-4m "), "7K4M");

  const valid = validateChallengeCode(" 7k-4m ");
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized, "7K4M");

  assert.equal(validateChallengeCode("   ").valid, false);
  assert.equal(validateChallengeCode("AB").valid, false);
  assert.equal(validateChallengeCode("A1B2C3D4E5F6G7").valid, false);
  assert.equal(validateChallengeCode("7K$M").valid, false);
});

test("computeOfflineChallengeResponse matches @pisolite/shared deterministically", () => {
  const result = computeOfflineChallengeResponse(TEST_SECRET_HEX, " 7k-4m ");
  const expected = generateChallengeResponse(TEST_SECRET_HEX, "7K4M");

  assert.equal(result.normalizedChallenge, "7K4M");
  assert.equal(result.code, expected);
  assert.match(result.code, /^\d{6}$/);
  assert.equal(verifyChallengeResponse(TEST_SECRET_HEX, "7K4M", result.code), true);

  assert.throws(
    () => computeOfflineChallengeResponse(TEST_SECRET_HEX, ""),
    /Enter the challenge code/,
  );
  assert.throws(
    () => computeOfflineChallengeResponse("bad-hex", "7K4M"),
    /Invalid hex secret/,
  );
});

test("createOfflineGrantDraft builds valid queue entry and rejects invalid inputs", () => {
  const nowMs = 1_700_000_000_000;
  const draft = createOfflineGrantDraft({
    pcId: "pc-01",
    minutes: 60,
    amountPesos: 20,
    nowMs,
    randomSuffix: "abc123",
  });

  assert.equal(draft.idempotency_key, `offline-pc-01-${nowMs}-abc123`);
  assert.equal(draft.pc_id, "pc-01");
  assert.equal(draft.minutes_granted, 60);
  assert.equal(draft.amount_pesos, 20);
  assert.equal(draft.granted_at, new Date(nowMs).toISOString());

  assert.throws(
    () => createOfflineGrantDraft({ pcId: "  ", minutes: 60, amountPesos: 20 }),
    /Select a PC/,
  );
  assert.throws(
    () => createOfflineGrantDraft({ pcId: "pc-01", minutes: 0, amountPesos: 20 }),
    /Duration minutes/,
  );
  assert.throws(
    () => createOfflineGrantDraft({ pcId: "pc-01", minutes: 30, amountPesos: -5 }),
    /Amount in PHP/,
  );
});
