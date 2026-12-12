import { NextRequest } from "next/server";
import { ownerTransferPcSchema } from "@pisolite/shared";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { publishOwnerSignal } from "@/lib/realtime";
import { transferGuestSession } from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerTransferPcSchema.parse(await request.json());
    await assertPcOwnership(shopId, body.to_pc_id);

    const result = await transferGuestSession({
      shopId,
      fromPcId: pcId,
      toPcId: body.to_pc_id,
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: body.to_pc_id });
    publishOwnerSignal(shopId, { event: "account_updated", pc_id: body.to_pc_id });

    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
