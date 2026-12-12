import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, ownerLinkPcSchema } from "@pisolite/shared";
import { db } from "@/db";
import { pcPairingTokens, pcSignals, pcs, shops } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { encryptSecret, randomHex, sha256Hex } from "@/lib/crypto";
import { isUniqueViolation } from "@/lib/db-errors";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { publishOwnerSignal } from "@/lib/realtime";
import { countActivePcs } from "@/lib/slot-cap";

export async function POST(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const body = ownerLinkPcSchema.parse(await request.json());
    const now = new Date();

    const deviceSecret = randomHex(32);
    const offlineOtpSecret = randomHex(32);

    const result = await db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`SELECT id, pc_id, expires_at FROM pc_pairing_tokens WHERE pair_code = ${body.pair_code.toUpperCase()} FOR UPDATE`,
      );
      const rows = Array.isArray(locked)
        ? locked
        : ((locked as { rows?: Array<Record<string, unknown>> }).rows ?? []);
      const tokenRow = rows[0] as
        | { id: string; pc_id: string | null; expires_at: string | Date }
        | undefined;

      if (!tokenRow) {
        throw new AppError(
          API_ERROR_CODES.NOT_FOUND,
          "Invalid or expired pairing code",
        );
      }

      const expiresAt = new Date(tokenRow.expires_at);
      if (tokenRow.pc_id !== null || expiresAt.getTime() <= now.getTime()) {
        throw new AppError(
          API_ERROR_CODES.INVALID_STATE,
          "Pairing code has already been claimed or expired",
        );
      }

      let createdPc: typeof pcs.$inferSelect;
      try {
        const [inserted] = await tx
          .insert(pcs)
          .values({
            shopId,
            label: body.label,
            keypadNumber: body.keypad_number ?? null,
            deviceSecretHash: sha256Hex(deviceSecret),
            offlineOtpSecretEnc: encryptSecret(offlineOtpSecret),
          })
          .returning();
        createdPc = inserted!;
      } catch (err) {
        if (isUniqueViolation(err, "pcs_shop_keypad_active_uniq")) {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            "Another active PC already uses that keypad number",
          );
        }
        throw err;
      }

      await tx.insert(pcSignals).values({ pcId: createdPc.id });

      await tx
        .update(pcPairingTokens)
        .set({
          shopId,
          pcId: createdPc.id,
          plainDeviceSecretEnc: encryptSecret(deviceSecret),
          claimedAt: now,
        })
        .where(eq(pcPairingTokens.id, tokenRow.id));

      const [shop] = await tx
        .select({ maxActivePcs: shops.maxActivePcs })
        .from(shops)
        .where(eq(shops.id, shopId))
        .limit(1);
      const activeCount = await countActivePcs(shopId, { now }, tx);
      const maxActivePcs = shop?.maxActivePcs ?? 1;

      return {
        pc: {
          id: createdPc.id,
          label: createdPc.label,
          keypad_number: createdPc.keypadNumber,
        },
        offline_otp_secret: offlineOtpSecret,
        ...(activeCount >= maxActivePcs
          ? {
              slot_warning: {
                active_count: activeCount,
                max_active_pcs: maxActivePcs,
                message: `Active PC slot limit (${activeCount}/${maxActivePcs}) is currently full.`,
              },
            }
          : {}),
      };
    });

    publishOwnerSignal(shopId, { event: "pc_updated", pc_id: result.pc.id });
    return jsonOk(result, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
