import { lte } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { pcPairingTokens } from "@/db/schema";
import { generatePairCode, randomHex, sha256Hex } from "@/lib/crypto";
import { handleRouteError, jsonOk } from "@/lib/http";
import { assertNotRateLimited, recordRateLimitFailure } from "@/lib/rate-limit";

const PAIR_TTL_MS = 10 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const rlKey = `pair_init:${ip}`;
    await assertNotRateLimited(rlKey);

    const now = new Date();
    // Lazily prune expired pairing tokens
    await db
      .delete(pcPairingTokens)
      .where(lte(pcPairingTokens.expiresAt, now));

    const pairCode = generatePairCode(8);
    const claimSecret = randomHex(32);
    const expiresAt = new Date(now.getTime() + PAIR_TTL_MS);

    await db.insert(pcPairingTokens).values({
      pairCode,
      claimSecretHash: sha256Hex(claimSecret),
      expiresAt,
    });

    // Gentle IP rate tracking (max 20 pair/init per minute)
    await recordRateLimitFailure(rlKey, {
      maxAttempts: 20,
      windowSec: 60,
      blockSec: 60,
    });

    return jsonOk(
      {
        pair_code: pairCode,
        claim_secret: claimSecret,
        expires_at: expiresAt.toISOString(),
      },
      201,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
