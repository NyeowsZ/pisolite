import {
  CHALLENGE_ALPHABET,
  TOTP_WINDOW_MINUTES,
  generateChallengeResponse,
  generateOfflineTotp,
} from "@pisolite/shared";
import type { NewOfflineGrantInput } from "./offline-store";

export { CHALLENGE_ALPHABET, TOTP_WINDOW_MINUTES };

/**
 * Matches @pisolite/shared's 60-second TOTP bucket: floor(unixSec / 60).
 */
export const TOTP_PERIOD_SECONDS = 60;

export interface OfflineRatePreset {
  label: string;
  minutes: number;
  amount_pesos: number;
}

export const DEFAULT_OFFLINE_PRESETS: readonly OfflineRatePreset[] = [
  { label: "15m", minutes: 15, amount_pesos: 5 },
  { label: "30m", minutes: 30, amount_pesos: 10 },
  { label: "1 hr", minutes: 60, amount_pesos: 20 },
  { label: "3 hrs", minutes: 180, amount_pesos: 50 },
] as const;

export interface TotpSnapshot {
  code: string;
  bucket: number;
  secondsRemaining: number;
  periodSeconds: number;
  expiresAtMs: number;
}

/**
 * Computes the wall-clock anchored TOTP code and remaining seconds in the current window.
 * Anchored strictly to `nowMs` (Date.now()) so background suspension never causes drift.
 */
export function getTotpSnapshot(
  secretHex: string,
  nowMs: number = Date.now(),
  periodSeconds: number = TOTP_PERIOD_SECONDS,
): TotpSnapshot {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new Error("Invalid timestamp");
  }
  if (!Number.isInteger(periodSeconds) || periodSeconds <= 0) {
    throw new Error("Invalid TOTP period");
  }

  const unixSec = Math.floor(nowMs / 1000);
  const bucket = Math.floor(unixSec / periodSeconds);
  const elapsedInWindow = unixSec % periodSeconds;
  const secondsRemaining = periodSeconds - elapsedInWindow;
  const expiresAtMs = (bucket + 1) * periodSeconds * 1000;
  const code = generateOfflineTotp(secretHex, unixSec);

  return {
    code,
    bucket,
    secondsRemaining,
    periodSeconds,
    expiresAtMs,
  };
}

/**
 * Formats a 6-digit code as "123 456" for high-legibility shop counter reading.
 */
export function formatSixDigitCode(code: string): string {
  const clean = code.replace(/\s+/g, "");
  if (clean.length !== 6) {
    return clean;
  }
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

/**
 * Normalizes a PC challenge code input (trims, removes spaces/hyphens, uppercases).
 */
export function normalizeChallengeInput(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toUpperCase();
}

export interface ChallengeValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * Validates a PC challenge code before computing a Challenge-Response code.
 */
export function validateChallengeCode(raw: string): ChallengeValidationResult {
  const normalized = normalizeChallengeInput(raw);
  if (normalized.length === 0) {
    return {
      valid: false,
      normalized,
      error: "Enter the challenge code shown on the PC lockscreen.",
    };
  }
  if (normalized.length < 4 || normalized.length > 12) {
    return {
      valid: false,
      normalized,
      error: "Challenge code must be 4 to 12 characters.",
    };
  }
  if (!/^[A-Z0-9]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Challenge code must contain only letters and numbers.",
    };
  }
  return { valid: true, normalized };
}

export interface ChallengeResponseResult {
  code: string;
  normalizedChallenge: string;
}

/**
 * Validates and computes the 6-digit Challenge-Response code matching @pisolite/shared and Go agent.
 */
export function computeOfflineChallengeResponse(
  secretHex: string,
  challenge: string,
): ChallengeResponseResult {
  const validation = validateChallengeCode(challenge);
  if (!validation.valid) {
    throw new Error(validation.error ?? "Invalid challenge code");
  }
  const code = generateChallengeResponse(secretHex, validation.normalized);
  return {
    code,
    normalizedChallenge: validation.normalized,
  };
}

export interface CreateOfflineGrantDraftParams {
  pcId: string;
  minutes: number;
  amountPesos: number;
  nowMs?: number;
  randomSuffix?: string;
}

/**
 * Builds a validated NewOfflineGrantInput ready for offlineGrantQueue.enqueue().
 */
export function createOfflineGrantDraft(
  params: CreateOfflineGrantDraftParams,
): NewOfflineGrantInput {
  const pcId = params.pcId.trim();
  if (!pcId) {
    throw new Error("Select a PC before logging an offline cash grant.");
  }
  if (!Number.isFinite(params.minutes) || params.minutes <= 0) {
    throw new Error("Duration minutes must be greater than 0.");
  }
  if (!Number.isFinite(params.amountPesos) || params.amountPesos < 0) {
    throw new Error("Amount in PHP must be 0 or greater.");
  }

  const nowMs = params.nowMs ?? Date.now();
  const suffix =
    params.randomSuffix ?? Math.random().toString(36).slice(2, 8);

  return {
    idempotency_key: `offline-${pcId}-${nowMs}-${suffix}`,
    pc_id: pcId,
    minutes_granted: Math.round(params.minutes),
    amount_pesos: Math.round(params.amountPesos * 100) / 100,
    granted_at: new Date(nowMs).toISOString(),
  };
}
