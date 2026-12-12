import { NextRequest } from "next/server";
import { API_ERROR_CODES, ownerLoginSchema } from "@pisolite/shared";
import { db } from "@/db";
import { shops } from "@/db/schema";
import { runSeed } from "@/db/seed";
import { constantTimeEqualStr } from "@/lib/crypto";
import { AppError, handleRouteError, jsonOk } from "@/lib/http";
import { signOwnerJwt } from "@/lib/jwt";
import {
  assertNotRateLimited,
  clearRateLimit,
  recordRateLimitFailure,
} from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  try {
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const body = ownerLoginSchema.parse(await request.json());
    const rlKey = `owner_login:${ip}:${body.username.toLowerCase()}`;

    await assertNotRateLimited(rlKey);

    const expectedUser = process.env.OWNER_USERNAME?.trim() || "owner";
    const expectedPass = process.env.OWNER_PASSWORD ?? "";

    const valid =
      expectedPass.length > 0 &&
      constantTimeEqualStr(body.username, expectedUser) &&
      constantTimeEqualStr(body.password, expectedPass);

    if (!valid) {
      await recordRateLimitFailure(rlKey);
      throw new AppError(
        API_ERROR_CODES.UNAUTHORIZED,
        "Invalid username or password",
      );
    }

    await clearRateLimit(rlKey);

    let [shop] = await db.select().from(shops).limit(1);
    if (!shop) {
      shop = await runSeed();
    }

    const { token, expiresAt } = await signOwnerJwt(shop.id);
    return jsonOk({ token, expires_at: expiresAt });
  } catch (err) {
    return handleRouteError(err);
  }
}
