import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "@/db";
import { shops } from "@/db/schema";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { verifyPcRequest } from "@/lib/pc-auth";

export async function GET(request: NextRequest) {
  try {
    const { shopId, pc } = await verifyPcRequest(request);
    const [shop] = await db
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    if (!shop) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, "Shop not found");
    }

    return jsonOk({
      shop_name: shop.name,
      pc_label: pc.label,
      keypad_number: pc.keypadNumber,
      rate_presets: shop.ratePresets,
      settings: shop.settings,
      recovery_password_hash: shop.recoveryPasswordHash,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
