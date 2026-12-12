const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/=+$/, "");
  const outLength = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(outLength);

  let buffer = 0;
  let bitsCollected = 0;
  let byteIndex = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const charIndex = BASE64_ALPHABET.indexOf(clean.charAt(i));
    if (charIndex === -1) {
      throw new Error("Invalid base64 character");
    }
    buffer = (buffer << 6) | charIndex;
    bitsCollected += 6;

    if (bitsCollected >= 8) {
      bitsCollected -= 8;
      bytes[byteIndex] = (buffer >> bitsCollected) & 0xff;
      byteIndex += 1;
    }
  }

  return bytes;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const c = bytes[i++] ?? 0;
    if (c < 0x80) {
      out += String.fromCharCode(c);
    } else if (c >= 0xc0 && c < 0xe0) {
      const c2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((c & 0x1f) << 6) | (c2 & 0x3f));
    } else if (c >= 0xe0 && c < 0xf0) {
      const c2 = bytes[i++] ?? 0;
      const c3 = bytes[i++] ?? 0;
      out += String.fromCharCode(((c & 0x0f) << 12) | ((c2 & 0x3f) << 6) | (c3 & 0x3f));
    } else {
      const c2 = bytes[i++] ?? 0;
      const c3 = bytes[i++] ?? 0;
      const c4 = bytes[i++] ?? 0;
      const codePoint =
        (((c & 0x07) << 18) | ((c2 & 0x3f) << 12) | ((c3 & 0x3f) << 6) | (c4 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (codePoint >> 10), 0xdc00 + (codePoint & 0x3ff));
    }
  }
  return out;
}

/**
 * Pure-JS base64url -> UTF-8 decoder (zero native / Node Buffer dependencies).
 */
export function decodeBase64UrlToUtf8(input: string): string {
  if (!input) {
    throw new Error("Empty base64url input");
  }
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = normalized.length % 4;
  if (remainder === 1) {
    throw new Error("Invalid base64url length");
  }
  const padded = remainder === 0 ? normalized : normalized + "=".repeat(4 - remainder);
  const bytes = decodeBase64ToBytes(padded);
  return decodeUtf8Bytes(bytes);
}

/**
 * Decode a JWT's payload segment without verifying its signature.
 * Returns null for any malformed token.
 */
export function decodeJwtPayload<T extends Record<string, unknown> = Record<string, unknown>>(
  token: string | null | undefined,
): T | null {
  if (!token || typeof token !== "string") {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  try {
    const json = decodeBase64UrlToUtf8(parts[1]);
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

/**
 * Fail-closed JWT expiration check with clock-skew buffer (default 30s).
 * Returns true if the token is missing, malformed, has no numeric `exp`, or is expired.
 */
export function isJwtExpired(
  token: string | null | undefined,
  skewSec = 30,
  nowMs = Date.now(),
): boolean {
  const payload = decodeJwtPayload<{ exp?: unknown }>(token);
  if (!payload || typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    return true;
  }
  const expiresAtMs = payload.exp * 1000;
  return expiresAtMs <= nowMs + skewSec * 1000;
}
