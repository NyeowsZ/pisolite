import { NextRequest } from "next/server";
import { ownerOfflineGrantsSyncSchema } from "@pisolite/shared";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { recordSale } from "@/lib/ledger";
import { publishOwnerSignal } from "@/lib/realtime";

export async function POST(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const body = ownerOfflineGrantsSyncSchema.parse(await request.json());

    let syncedCount = 0;
    let skippedCount = 0;

    for (const grant of body.grants) {
      await assertPcOwnership(shopId, grant.pc_id, { allowUnlinked: true });
      const res = await recordSale({
        shopId,
        amountPesos: grant.amount_pesos,
        minutesGranted: grant.minutes_granted,
        source: "offline_code",
        targetType: "guest_session",
        pcId: grant.pc_id,
        idempotencyKey: grant.idempotency_key,
        createdAt: new Date(grant.granted_at),
      });
      if (res.inserted) syncedCount++;
      else skippedCount++;
    }

    if (syncedCount > 0) {
      publishOwnerSignal(shopId, { event: "sales_updated" });
    }

    return jsonOk({
      synced_count: syncedCount,
      skipped_count: skippedCount,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
