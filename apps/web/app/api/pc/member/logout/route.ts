import { NextRequest } from "next/server";
import { pcMemberLogoutSchema } from "@pisolite/shared";
import { handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import { publishOwnerSignal } from "@/lib/realtime";
import { endSession, settleExpiredSessions } from "@/lib/session-engine";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    let rawBody: unknown = {};
    try {
      rawBody = await request.json();
    } catch {
      rawBody = {};
    }
    pcMemberLogoutSchema.parse(rawBody);

    const now = new Date();
    await settleExpiredSessions(shopId, { pcId, now });

    const res = await endSession({
      shopId,
      pcId,
      reasonStatus: "ended",
      now,
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });
    return jsonOk({ balance_seconds: res.balanceSeconds ?? 0 });
  } catch (err) {
    return handleRouteError(err);
  }
}
