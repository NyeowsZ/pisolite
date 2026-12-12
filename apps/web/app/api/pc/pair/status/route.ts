import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "@/db";
import { pcPairingTokens, pcs } from "@/db/schema";
import { constantTimeEqualStr, decryptSecret, sha256Hex } from "@/lib/crypto";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    const pairCode = request.nextUrl.searchParams
      .get("pair_code")
      ?.trim()
      .toUpperCase();
    const claimSecret = request.headers.get("x-claim-secret")?.trim();

    if (!pairCode || !claimSecret) {
      throw new AppError(
        API_ERROR_CODES.UNAUTHORIZED,
        "Missing pair_code or X-Claim-Secret",
      );
    }

    const [token] = await db
      .select()
      .from(pcPairingTokens)
      .where(eq(pcPairingTokens.pairCode, pairCode))
      .limit(1);

    if (!token || token.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        API_ERROR_CODES.NOT_FOUND,
        "Pairing token not found or expired",
      );
    }

    const providedHash = sha256Hex(claimSecret);
    if (!constantTimeEqualStr(providedHash, token.claimSecretHash)) {
      throw new AppError(
        API_ERROR_CODES.UNAUTHORIZED,
        "Invalid X-Claim-Secret",
      );
    }

    if (!token.pcId || !token.plainDeviceSecretEnc) {
      return jsonOk({ status: "pending" });
    }

    const [pc] = await db
      .select()
      .from(pcs)
      .where(eq(pcs.id, token.pcId))
      .limit(1);

    if (!pc) {
      return jsonOk({ status: "pending" });
    }

    return jsonOk({
      status: "linked",
      pc_id: pc.id,
      device_secret: decryptSecret(token.plainDeviceSecretEnc),
      offline_otp_secret: decryptSecret(pc.offlineOtpSecretEnc),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
