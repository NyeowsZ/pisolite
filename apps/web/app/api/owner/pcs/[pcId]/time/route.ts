import { NextRequest } from "next/server";
import { ownerGrantTimeSchema } from "@pisolite/shared";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { publishOwnerSignal } from "@/lib/realtime";
import { grantGuestTime } from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerGrantTimeSchema.parse(await request.json());
    const presetSnapshot =
      body.preset_id || body.preset_label
        ? {
            id: body.preset_id ?? null,
            version: body.preset_version ?? null,
            label: body.preset_label ?? null,
          }
        : null;

    const session = await grantGuestTime({
      shopId,
      pcId,
      minutes: body.minutes,
      amountPesos: body.amount_pesos,
      presetSnapshot,
      idempotencyKey: body.idempotency_key ?? null,
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    if (body.amount_pesos > 0) {
      publishOwnerSignal(shopId, { event: "sales_updated", pc_id: pcId });
    }

    return jsonOk({ session });
  } catch (err) {
    return handleRouteError(err);
  }
}
