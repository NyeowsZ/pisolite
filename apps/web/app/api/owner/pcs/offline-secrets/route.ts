import { and, asc, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { pcs } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { handleRouteError, jsonOk } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);

    const rows = await db
      .select({
        id: pcs.id,
        label: pcs.label,
        offlineOtpSecretEnc: pcs.offlineOtpSecretEnc,
      })
      .from(pcs)
      .where(and(eq(pcs.shopId, shopId), isNull(pcs.unlinkedAt)))
      .orderBy(asc(pcs.label));

    return jsonOk({
      pcs: rows.map((r) => ({
        pc_id: r.id,
        label: r.label,
        offline_otp_secret: decryptSecret(r.offlineOtpSecretEnc),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
