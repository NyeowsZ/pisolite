import { NextRequest } from "next/server";
import { handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import { publishOwnerSignal } from "@/lib/realtime";
import { setMaintenance } from "@/lib/session-engine";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    await setMaintenance({ shopId, pcId, enabled: false });
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    return jsonOk({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
