import { NextRequest } from "next/server";
import { API_ERROR_CODES } from "@pisolite/shared";
import { verifyOwnerRequest } from "@/lib/auth";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { isRealtimeEnabled, mintOwnerRealtimeToken } from "@/lib/jwt";

export async function POST(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);

    if (!isRealtimeEnabled()) {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        "Realtime broadcast is disabled or unconfigured",
      );
    }

    const { token, channel, expiresAt } = await mintOwnerRealtimeToken(shopId);
    return jsonOk({
      token,
      channel,
      expires_at: expiresAt,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
