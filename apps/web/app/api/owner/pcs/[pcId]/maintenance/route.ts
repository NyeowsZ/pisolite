import { NextRequest } from "next/server";
import { ownerMaintenanceSchema } from "@pisolite/shared";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { publishOwnerSignal } from "@/lib/realtime";
import { setMaintenance } from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerMaintenanceSchema.parse(await request.json());
    const outcome = await setMaintenance({
      shopId,
      pcId,
      enabled: body.enabled,
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    if (outcome.changed && body.enabled) {
      publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });
    }
    return jsonOk({ ok: true, ...outcome });
  } catch (err) {
    return handleRouteError(err);
  }
}
