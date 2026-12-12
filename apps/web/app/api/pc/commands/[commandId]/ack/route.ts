import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "@/db";
import { pcCommands } from "@/db/schema";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import { publishOwnerSignal } from "@/lib/realtime";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ commandId: string }> },
) {
  try {
    const { pcId, shopId } = await verifyPcRequest(request);
    const { commandId } = await context.params;

    const [updated] = await db
      .update(pcCommands)
      .set({ status: "acked", ackedAt: new Date() })
      .where(and(eq(pcCommands.id, commandId), eq(pcCommands.pcId, pcId)))
      .returning();

    if (!updated) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Command not found");
    }

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    return jsonOk({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
