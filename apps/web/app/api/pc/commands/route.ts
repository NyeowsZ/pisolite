import { and, asc, eq, lte } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { pcCommands } from "@/db/schema";
import { handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";

const COMMAND_EXPIRE_MS = 2 * 60 * 1000;

export async function GET(request: NextRequest) {
  try {
    const { pcId } = await verifyPcRequest(request);
    const cutoff = new Date(Date.now() - COMMAND_EXPIRE_MS);

    await db
      .update(pcCommands)
      .set({ status: "expired" })
      .where(
        and(
          eq(pcCommands.pcId, pcId),
          eq(pcCommands.status, "pending"),
          lte(pcCommands.createdAt, cutoff),
        ),
      );

    const pending = await db
      .select()
      .from(pcCommands)
      .where(and(eq(pcCommands.pcId, pcId), eq(pcCommands.status, "pending")))
      .orderBy(asc(pcCommands.createdAt));

    return jsonOk({
      commands: pending.map((c) => ({
        id: c.id,
        action: c.action,
        created_at: c.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
