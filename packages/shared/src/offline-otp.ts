import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";

/**
 * Unambiguous 32-character alphabet for 4-char offline challenge codes
 * (excludes 0, 1, I, O to prevent misreading on shop screens).
 */
export const CHALLENGE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TOTP_WINDOW_MINUTES = 4;

const utf8Encoder = new TextEncoder();

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error("Invalid hex secret");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function truncateHmacTo6Digits(mac: Uint8Array): string {
  const b0 = mac[0] ?? 0;
  const b1 = mac[1] ?? 0;
  const b2 = mac[2] ?? 0;
  const b3 = mac[3] ?? 0;
  const num = (((b0 & 0x7f) << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
  return String(num % 1_000_000).padStart(6, "0");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a 6-digit numeric TOTP code for a given 60-second unix bucket:
 * HMAC-SHA256(hexDecode(secretHex), "totp:" + floor(unixSec / 60))
 */
export function generateOfflineTotp(secretHex: string, unixSec: number): string {
  const secretBytes = hexToBytes(secretHex);
  const bucket = Math.floor(unixSec / 60);
  const msg = utf8Encoder.encode(`totp:${bucket}`);
  const mac = hmac(sha256, secretBytes, msg);
  return truncateHmacTo6Digits(mac);
}

/**
 * Verifies a 6-digit numeric TOTP code within ±windowMinutes (default ±4 min).
 */
export function verifyOfflineTotp(
  secretHex: string,
  code: string,
  unixSec: number,
  windowMinutes = TOTP_WINDOW_MINUTES,
): boolean {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return false;

  const secretBytes = hexToBytes(secretHex);
  const baseBucket = Math.floor(unixSec / 60);

  for (let offset = -windowMinutes; offset <= windowMinutes; offset++) {
    const msg = utf8Encoder.encode(`totp:${baseBucket + offset}`);
    const expected = truncateHmacTo6Digits(hmac(sha256, secretBytes, msg));
    if (constantTimeEqual(expected, normalized)) {
      return true;
    }
  }
  return false;
}

/**
 * Generates a 6-digit numeric Challenge-Response code (clock-independent):
 * HMAC-SHA256(hexDecode(secretHex), "chal:" + UPPER(challenge))
 */
export function generateChallengeResponse(secretHex: string, challenge: string): string {
  const normalizedChallenge = challenge.trim().toUpperCase();
  if (normalizedChallenge.length === 0) {
    throw new Error("Challenge code must not be empty");
  }
  const secretBytes = hexToBytes(secretHex);
  const msg = utf8Encoder.encode(`chal:${normalizedChallenge}`);
  const mac = hmac(sha256, secretBytes, msg);
  return truncateHmacTo6Digits(mac);
}

/**
 * Verifies a 6-digit numeric Challenge-Response code.
 */
export function verifyChallengeResponse(
  secretHex: string,
  challenge: string,
  responseCode: string,
): boolean {
  const normalizedCode = responseCode.trim();
  if (!/^\d{6}$/.test(normalizedCode)) return false;
  if (challenge.trim().length === 0) return false;

  const expected = generateChallengeResponse(secretHex, challenge);
  return constantTimeEqual(expected, normalizedCode);
}
