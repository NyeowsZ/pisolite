import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, ownerPatchPcSchema } from "@pisolite/shared";
import { db } from "@/db";
import { pcs } from "@/db/schema";
import { assertPcOwnership, verifyOwnerRequest } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { emitSignal, publishOwnerSignal } from "@/lib/realtime";
import { endSession, settleExpiredSessions } from "@/lib/session-engine";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);

    const body = ownerPatchPcSchema.parse(await request.json());

    let updated: typeof pcs.$inferSelect;
    try {
      const [row] = await db
        .update(pcs)
        .set({
          ...(body.label !== undefined ? { label: body.label } : {}),
          ...(body.keypad_number !== undefined
            ? { keypadNumber: body.keypad_number }
            : {}),
        })
        .where(eq(pcs.id, pcId))
        .returning();
      updated = row!;
    } catch (err) {
      if (isUniqueViolation(err, "pcs_shop_keypad_active_uniq")) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          "Another active PC already uses that keypad number",
        );
      }
      throw err;
    }

    await emitSignal(pcId, "config");
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });

    return jsonOk({
      pc: {
        id: updated.id,
        label: updated.label,
        keypad_number: updated.keypadNumber,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ pcId: string }> },
) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const { pcId } = await context.params;
    await assertPcOwnership(shopId, pcId);
    const now = new Date();

    await db.transaction(async (tx) => {
      await settleExpiredSessions(shopId, { pcId, now }, tx);
      await endSession({
        shopId,
        pcId,
        reasonStatus: "kicked",
        now,
        executor: tx,
      });
      await tx
        .update(pcs)
        .set({
          unlinkedAt: now,
          isMaintenance: false,
          maintenanceStartedAt: null,
        })
        .where(eq(pcs.id, pcId));
    });

    await emitSignal(pcId, "command");
    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
