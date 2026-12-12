import { NextRequest } from "next/server";
import { ownerPausePcSchema } from "@pisolite/shared";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { publishOwnerSignal } from "@/lib/realtime";
import { pauseOrResumeSession } from "@/lib/session-engine";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerPausePcSchema.parse(await request.json());
    const session = await pauseOrResumeSession({
      shopId,
      pcId,
      paused: body.paused,
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    return jsonOk({
      session: {
        id: session.id,
        status: session.status,
        remaining_seconds: session.remaining_seconds,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
