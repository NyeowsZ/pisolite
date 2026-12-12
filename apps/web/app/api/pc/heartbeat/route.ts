import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { pcHeartbeatSchema } from "@pisolite/shared";
import { db } from "@/db";
import { pcSignals, pcs } from "@/db/schema";
import { handleRouteError, jsonOk } from "@/lib/http";
import { isRealtimeEnabled, mintPcSignalToken } from "@/lib/jwt";
import { verifyPcRequest } from "@/lib/pc-auth";
import { publishOwnerSignal } from "@/lib/realtime";
import { settleExpiredSessions } from "@/lib/session-engine";
import { enforceSlotCap, getActiveHeartbeatCutoff } from "@/lib/slot-cap";

export async function POST(request: NextRequest) {
  try {
    const { pcId, shopId, pc } = await verifyPcRequest(request);
    const body = pcHeartbeatSchema.parse(await request.json());
    const now = new Date();

    const settledCount = await settleExpiredSessions(shopId, { pcId, now });

    const cutoff = getActiveHeartbeatCutoff(now);
    const leaseExpired =
      !pc.lastHeartbeatAt || pc.lastHeartbeatAt.getTime() <= cutoff.getTime();

    if (leaseExpired) {
      await enforceSlotCap(shopId, pcId, now);
    }

    await db
      .update(pcs)
      .set({
        lastHeartbeatAt: now,
        lastLocalState: body.local_state,
      })
      .where(eq(pcs.id, pcId));

    const [sig] = await db
      .select()
      .from(pcSignals)
      .where(eq(pcSignals.pcId, pcId))
      .limit(1);

    let realtimeToken: string | undefined;
    if (body.refresh_token && isRealtimeEnabled()) {
      const minted = await mintPcSignalToken(pcId);
      realtimeToken = minted.token;
    }

    if (pc.lastLocalState !== body.local_state || settledCount > 0 || leaseExpired) {
      publishOwnerSignal(shopId, { event: "pc_updated", pc_id: pcId });
    }
    if (settledCount > 0) {
      publishOwnerSignal(shopId, { event: "account_updated", pc_id: pcId });
    }

    return jsonOk({
      ok: true,
      signal_versions: {
        session_ver: sig?.sessionVer ?? 0,
        config_ver: sig?.configVer ?? 0,
        command_ver: sig?.commandVer ?? 0,
      },
      ...(realtimeToken ? { realtime_token: realtimeToken } : {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
