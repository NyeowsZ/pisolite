import { NextRequest } from "next/server";
import { ownerPcCommandSchema } from "@pisolite/shared";
import { db } from "@/db";
import { pcCommands } from "@/db/schema";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { handleRouteError, jsonOk } from "@/lib/http";
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerPcCommandSchema.parse(await request.json());
    const [cmd] = await db
      .insert(pcCommands)
      .values({
        pcId,
        action: body.action,
        status: "pending",
      })
      .returning();

    await emitSignal(pcId, "command");
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    return jsonOk(
      {
        command: {
          id: cmd!.id,
          action: cmd!.action,
          status: cmd!.status,
          created_at: cmd!.createdAt.toISOString(),
        },
      },
      201,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
