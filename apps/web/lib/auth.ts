import { and, eq } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "../db/index";
import { customerAccounts, pcs, shops } from "../db/schema";
import { AppError } from "./http";
import { verifyOwnerJwt } from "./jwt";

export interface AuthenticatedOwner {
  shopId: string;
  role: "owner";
}

export async function verifyOwnerRequest(
  request: Request,
): Promise<AuthenticatedOwner> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    throw new AppError(
      API_ERROR_CODES.UNAUTHORIZED,
      "Missing or invalid Authorization header",
    );
  }

  let claims: { shop_id: string; role: "owner" };
  try {
    claims = await verifyOwnerJwt(match[1].trim());
  } catch {
    throw new AppError(
      API_ERROR_CODES.UNAUTHORIZED,
      "Invalid or expired owner token",
    );
  }

  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(eq(shops.id, claims.shop_id))
    .limit(1);

  if (!shop) {
    throw new AppError(
      API_ERROR_CODES.UNAUTHORIZED,
      "Authenticated shop no longer exists",
    );
  }

  return { shopId: shop.id, role: claims.role };
}

export async function assertPcOwnership(
  shopId: string,
  pcId: string,
  options?: { allowUnlinked?: boolean },
) {
  const [pc] = await db.select().from(pcs).where(eq(pcs.id, pcId)).limit(1);
  if (!pc) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, "PC not found");
  }
  if (pc.shopId !== shopId) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, "PC belongs to another shop");
  }
  if (!options?.allowUnlinked && pc.unlinkedAt !== null) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, "PC has been unlinked");
  }
  return pc;
}

export async function assertAccountOwnership(shopId: string, accountId: string) {
  const [account] = await db
    .select()
    .from(customerAccounts)
    .where(
      and(
        eq(customerAccounts.id, accountId),
        eq(customerAccounts.shopId, shopId),
      ),
    )
    .limit(1);

  if (!account) {
    // Check if it exists in another shop for accurate 403 vs 404
    const [other] = await db
      .select({ id: customerAccounts.id })
      .from(customerAccounts)
      .where(eq(customerAccounts.id, accountId))
      .limit(1);
    if (other) {
      throw new AppError(
        API_ERROR_CODES.FORBIDDEN,
        "Account belongs to another shop",
      );
    }
    throw new AppError(API_ERROR_CODES.NOT_FOUND, "Customer account not found");
  }
  return account;
}
