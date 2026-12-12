import { ApiError } from "./api-client";

export const PAIR_CODE_MIN_LENGTH = 4;
export const PAIR_CODE_MAX_LENGTH = 32;
export const PC_LABEL_MAX_LENGTH = 40;
export const KEYPAD_NUMBER_MIN = 1;
export const KEYPAD_NUMBER_MAX = 999;

const PAIR_CODE_PATTERN = /^[A-Z0-9_-]+$/;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

const CODE_KEYS = [
  "pair_code",
  "pairCode",
  "code",
  "pairing_code",
  "pairingCode",
  "token",
] as const;

const LABEL_KEYS = ["label", "pc_label", "pcLabel", "name"] as const;
const KEYPAD_KEYS = ["keypad_number", "keypadNumber", "keypad"] as const;

export type QrPayloadSource = "json" | "url" | "raw";

export type ParsedQrPayloadResult =
  | {
      ok: true;
      pairCode: string;
      source: QrPayloadSource;
      suggestedLabel?: string;
      suggestedKeypadNumber?: number | null;
    }
  | {
      ok: false;
      error: string;
    };

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/**
 * Normalizes a raw pairing code by trimming, removing internal whitespace,
 * and uppercasing.
 */
export function normalizePairCode(raw: string): string {
  return raw.trim().replace(/\s+/g, "").toUpperCase();
}

function validateNormalizedPairCode(code: string): ValidationResult<string> {
  if (!code) {
    return { ok: false, error: "Pairing code is required." };
  }
  if (code.length < PAIR_CODE_MIN_LENGTH) {
    return {
      ok: false,
      error: `Pairing code must be at least ${PAIR_CODE_MIN_LENGTH} characters.`,
    };
  }
  if (code.length > PAIR_CODE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Pairing code must be at most ${PAIR_CODE_MAX_LENGTH} characters.`,
    };
  }
  if (!PAIR_CODE_PATTERN.test(code)) {
    return {
      ok: false,
      error:
        "Pairing code may only contain letters, numbers, hyphens, or underscores.",
    };
  }
  return { ok: true, value: code };
}

function extractOptionalLabel(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > PC_LABEL_MAX_LENGTH) return undefined;
  return trimmed;
}

function extractOptionalKeypad(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    if (raw >= KEYPAD_NUMBER_MIN && raw <= KEYPAD_NUMBER_MAX) {
      return raw;
    }
    return undefined;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (parsed >= KEYPAD_NUMBER_MIN && parsed <= KEYPAD_NUMBER_MAX) {
      return parsed;
    }
  }
  return undefined;
}

function parseJsonPayload(trimmed: string): ParsedQrPayloadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "Invalid QR code JSON payload." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "QR code JSON must be an object." };
  }

  const record = parsed as Record<string, unknown>;
  let rawCode: string | null = null;
  for (const key of CODE_KEYS) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) {
      rawCode = val;
      break;
    }
  }

  if (!rawCode) {
    return {
      ok: false,
      error: "QR code JSON does not contain a pairing code.",
    };
  }

  const normalized = normalizePairCode(rawCode);
  const validated = validateNormalizedPairCode(normalized);
  if (!validated.ok) return validated;

  let suggestedLabel: string | undefined;
  for (const key of LABEL_KEYS) {
    suggestedLabel = extractOptionalLabel(record[key]);
    if (suggestedLabel) break;
  }

  let suggestedKeypadNumber: number | undefined;
  for (const key of KEYPAD_KEYS) {
    suggestedKeypadNumber = extractOptionalKeypad(record[key]);
    if (suggestedKeypadNumber !== undefined) break;
  }

  return {
    ok: true,
    pairCode: validated.value,
    source: "json",
    ...(suggestedLabel ? { suggestedLabel } : {}),
    ...(suggestedKeypadNumber !== undefined ? { suggestedKeypadNumber } : {}),
  };
}

function parseUrlPayload(trimmed: string): ParsedQrPayloadResult {
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid pairing URL in QR code." };
  }

  let rawCode: string | null = null;
  for (const key of CODE_KEYS) {
    const val = url.searchParams.get(key);
    if (val && val.trim().length > 0) {
      rawCode = val;
      break;
    }
  }

  // Fallback: support path-based URLs like pisolite://pair/ABCD1234 or https://host/pair/ABCD1234
  if (!rawCode) {
    const segments = url.pathname
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    const lastSegment = segments[segments.length - 1];
    if (
      lastSegment &&
      (url.hostname.toLowerCase() === "pair" ||
        url.hostname.toLowerCase() === "link" ||
        segments.some(
          (s) => s.toLowerCase() === "pair" || s.toLowerCase() === "link",
        ))
    ) {
      const lowerLast = lastSegment.toLowerCase();
      if (lowerLast !== "pair" && lowerLast !== "link") {
        rawCode = decodeURIComponent(lastSegment);
      }
    }
  }

  if (!rawCode) {
    return {
      ok: false,
      error: "QR code URL does not contain a pairing code.",
    };
  }

  const normalized = normalizePairCode(rawCode);
  const validated = validateNormalizedPairCode(normalized);
  if (!validated.ok) return validated;

  let suggestedLabel: string | undefined;
  for (const key of LABEL_KEYS) {
    suggestedLabel = extractOptionalLabel(url.searchParams.get(key));
    if (suggestedLabel) break;
  }

  let suggestedKeypadNumber: number | undefined;
  for (const key of KEYPAD_KEYS) {
    suggestedKeypadNumber = extractOptionalKeypad(url.searchParams.get(key));
    if (suggestedKeypadNumber !== undefined) break;
  }

  return {
    ok: true,
    pairCode: validated.value,
    source: "url",
    ...(suggestedLabel ? { suggestedLabel } : {}),
    ...(suggestedKeypadNumber !== undefined ? { suggestedKeypadNumber } : {}),
  };
}

/**
 * Parses a raw QR payload or manual input into a normalized pairing code.
 * Supports:
 * - JSON objects (`{"pair_code":"ABCD1234","label":"PC-01"}`)
 * - URLs (`pisolite://pair?code=ABCD1234`, `https://.../pair?pair_code=ABCD1234`, `pisolite://pair/ABCD1234`)
 * - Raw pairing codes (`ABCD1234`, `abcd 1234`)
 */
export function parsePairingQrPayload(rawInput: string): ParsedQrPayloadResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: "Pairing code is required." };
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return parseJsonPayload(trimmed);
  }

  if (URL_SCHEME_PATTERN.test(trimmed)) {
    return parseUrlPayload(trimmed);
  }

  const normalized = normalizePairCode(trimmed);
  const validated = validateNormalizedPairCode(normalized);
  if (!validated.ok) return validated;

  return {
    ok: true,
    pairCode: validated.value,
    source: "raw",
  };
}

/**
 * Validates and trims a PC label (1..40 chars, matching `ownerLinkPcSchema`).
 */
export function validatePcLabel(raw: string): ValidationResult<string> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "PC name is required (e.g. PC-01)." };
  }
  if (trimmed.length > PC_LABEL_MAX_LENGTH) {
    return {
      ok: false,
      error: `PC name must be at most ${PC_LABEL_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Parses an optional keypad number input (empty -> null, or integer 1..999).
 */
export function parseKeypadNumber(raw: string): ValidationResult<number | null> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Keypad number must be a whole number between ${KEYPAD_NUMBER_MIN} and ${KEYPAD_NUMBER_MAX}.`,
    };
  }
  const value = Number.parseInt(trimmed, 10);
  if (value < KEYPAD_NUMBER_MIN || value > KEYPAD_NUMBER_MAX) {
    return {
      ok: false,
      error: `Keypad number must be between ${KEYPAD_NUMBER_MIN} and ${KEYPAD_NUMBER_MAX}.`,
    };
  }
  return { ok: true, value };
}

/**
 * Formats an error thrown by `ownerApi.linkPc` into a clear, actionable message.
 */
export function formatLinkPcError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case "NOT_FOUND":
        return "Invalid or expired pairing code. Check the code on the PC screen and try again.";
      case "INVALID_STATE":
        return "This pairing code has already been used or expired. Refresh the PC pairing screen to generate a new code.";
      case "CONFLICT":
        return "Another active PC already uses that keypad number. Choose a different number or leave it blank.";
      case "UNAUTHORIZED":
        return "Your session expired. Please sign in again.";
      case "VALIDATION_ERROR":
        return err.message || "Please check the pairing code and PC name.";
      default:
        return err.message || "Could not link PC. Please try again.";
    }
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return "Could not link PC. Check your connection and try again.";
}
