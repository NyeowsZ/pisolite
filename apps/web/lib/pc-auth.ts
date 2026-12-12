import { eq } from "drizzle-orm";
import { API_ERROR_CODES } from "@pisolite/shared";
import { db } from "../db/index";
import { pcs } from "../db/schema";
import { sha256Hex } from "./crypto";
import { AppError } from "./http";

export interface AuthenticatedPc {
  pcId: string;
  shopId: string;
  pc: typeof pcs.$inferSelect;
}

export async function verifyPcRequest(request: Request): Promise<AuthenticatedPc> {
  const secret = request.headers.get("x-device-secret")?.trim();
  if (!secret) {
    throw new AppError(
      API_ERROR_CODES.UNAUTHORIZED,
      "Missing X-Device-Secret header",
    );
  }

  const secretHash = sha256Hex(secret);
  const [pc] = await db
    .select()
    .from(pcs)
    .where(eq(pcs.deviceSecretHash, secretHash))
    .limit(1);

  if (!pc) {
    throw new AppError(
      API_ERROR_CODES.UNAUTHORIZED,
      "Invalid device secret",
    );
  }

  if (pc.unlinkedAt !== null) {
    throw new AppError(
      API_ERROR_CODES.DEVICE_UNLINKED,
      "This PC has been unlinked",
    );
  }

  return {
    pcId: pc.id,
    shopId: pc.shopId,
    pc,
  };
}
