import { NextRequest } from "next/server";
import { handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";
import { emitSignal } from "@/lib/realtime";

export async function POST(request: NextRequest) {
  try {
    const { pcId } = await verifyPcRequest(request);
    await emitSignal(pcId, "config");
    return jsonOk({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
