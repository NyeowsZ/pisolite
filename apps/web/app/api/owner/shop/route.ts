import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES, ownerShopPatchSchema } from "@pisolite/shared";
import { db } from "@/db";
import { pcs, shops } from "@/db/schema";
import { verifyOwnerRequest } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { emitMany, publishOwnerSignal } from "@/lib/realtime";

function formatShop(shop: typeof shops.$inferSelect) {
  return {
    id: shop.id,
    name: shop.name,
    plan_tier: shop.planTier,
    max_active_pcs: shop.maxActivePcs,
    rate_presets: shop.ratePresets,
    settings: shop.settings,
    has_recovery_password: Boolean(shop.recoveryPasswordHash),
  };
}

export async function GET(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const [shop] = await db
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    if (!shop) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Shop not found");
    }

    return jsonOk({ shop: formatShop(shop) });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { shopId } = await verifyOwnerRequest(request);
    const body = ownerShopPatchSchema.parse(await request.json());

    const [current] = await db
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    if (!current) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Shop not found");
    }

    const nextSettings = body.settings
      ? {
          ...current.settings,
          ...body.settings,
          wallpaper_rev:
            body.settings.wallpaper_url !== undefined &&
            body.settings.wallpaper_url !== current.settings.wallpaper_url
              ? (current.settings.wallpaper_rev ?? 0) + 1
              : current.settings.wallpaper_rev ?? 0,
        }
      : current.settings;

    const recoveryPasswordHash = body.recovery_password
      ? await hashPassword(body.recovery_password)
      : current.recoveryPasswordHash;

    const [updated] = await db
      .update(shops)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.rate_presets !== undefined
          ? { ratePresets: body.rate_presets }
          : {}),
        settings: nextSettings,
        recoveryPasswordHash,
        updatedAt: new Date(),
      })
      .where(eq(shops.id, shopId))
      .returning();

    const linkedPcs = await db
      .select({ id: pcs.id })
      .from(pcs)
      .where(and(eq(pcs.shopId, shopId), isNull(pcs.unlinkedAt)));

    await emitMany(
      linkedPcs.map((p) => p.id),
      "config",
    );
    publishOwnerSignal(shopId, { event: "shop_updated" });

    return jsonOk({ shop: formatShop(updated!) });
  } catch (err) {
    return handleRouteError(err);
  }
}
