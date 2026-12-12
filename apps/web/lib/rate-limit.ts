import { eq } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "../db/index";
import { authRateLimits } from "../db/schema";
import { AppError } from "./http";

export interface RateLimitOptions {
  maxAttempts?: number;
  windowSec?: number;
  blockSec?: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_SEC = 60;
const DEFAULT_BLOCK_SEC = 60;

export async function assertNotRateLimited(key: string, now = new Date()) {
  const [row] = await db
    .select()
    .from(authRateLimits)
    .where(eq(authRateLimits.key, key))
    .limit(1);

  if (row?.blockedUntil && row.blockedUntil.getTime() > now.getTime()) {
    const retryAfterSec = Math.ceil(
      (row.blockedUntil.getTime() - now.getTime()) / 1000,
    );
    throw new AppError(
      API_ERROR_CODES.RATE_LIMITED,
      "Too many failed attempts. Please try again later.",
      { retry_after_seconds: retryAfterSec },
    );
  }
}

export async function recordRateLimitFailure(
  key: string,
  options?: RateLimitOptions,
  now = new Date(),
) {
  const maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = (options?.windowSec ?? DEFAULT_WINDOW_SEC) * 1000;
  const blockMs = (options?.blockSec ?? DEFAULT_BLOCK_SEC) * 1000;

  const [existing] = await db
    .select()
    .from(authRateLimits)
    .where(eq(authRateLimits.key, key))
    .limit(1);

  if (!existing) {
    const blockedUntil =
      1 >= maxAttempts ? new Date(now.getTime() + blockMs) : null;
    await db
      .insert(authRateLimits)
      .values({
        key,
        failedCount: 1,
        windowStartedAt: now,
        blockedUntil,
      })
      .onConflictDoNothing();
    return;
  }

  const windowExpired = now.getTime() - existing.windowStartedAt.getTime() > windowMs;
  const nextCount = windowExpired ? 1 : existing.failedCount + 1;
  const nextWindowStart = windowExpired ? now : existing.windowStartedAt;
  const blockedUntil =
    nextCount >= maxAttempts ? new Date(now.getTime() + blockMs) : null;

  await db
    .update(authRateLimits)
    .set({
      failedCount: nextCount,
      windowStartedAt: nextWindowStart,
      blockedUntil,
    })
    .where(eq(authRateLimits.key, key));
}

export async function clearRateLimit(key: string) {
  await db.delete(authRateLimits).where(eq(authRateLimits.key, key));
}
