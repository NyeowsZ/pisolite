import { SignJWT, jwtVerify } from "jose";

const utf8 = new TextEncoder();

export interface OwnerJwtClaims {
  shop_id: string;
  role: "owner";
}

function getOwnerJwtSecret(): Uint8Array {
  const secret = process.env.OWNER_JWT_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error("OWNER_JWT_SECRET must be configured (>=16 chars)");
  }
  return utf8.encode(secret);
}

function getSupabaseJwtSecret(): Uint8Array {
  const secret = process.env.SUPABASE_JWT_SECRET?.trim();
  if (!secret) {
    throw new Error("SUPABASE_JWT_SECRET is not configured");
  }
  return utf8.encode(secret);
}

export function isRealtimeEnabled(): boolean {
  return (
    process.env.REALTIME_ENABLED === "true" &&
    Boolean(process.env.SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) &&
    Boolean(process.env.SUPABASE_JWT_SECRET?.trim())
  );
}

export async function signOwnerJwt(shopId: string): Promise<{
  token: string;
  expiresAt: string;
}> {
  const ttlSec = Number(process.env.OWNER_JWT_TTL_SECONDS ?? "86400");
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + (Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec : 86400);

  const token = await new SignJWT({ shop_id: shopId, role: "owner" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(shopId)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .sign(getOwnerJwtSecret());

  return {
    token,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

export async function verifyOwnerJwt(token: string): Promise<OwnerJwtClaims> {
  const { payload } = await jwtVerify(token, getOwnerJwtSecret(), {
    algorithms: ["HS256"],
  });
  if (typeof payload.shop_id !== "string" || payload.role !== "owner") {
    throw new Error("Invalid owner JWT claims");
  }
  return {
    shop_id: payload.shop_id,
    role: "owner",
  };
}

export async function mintPcSignalToken(pcId: string): Promise<{
  token: string;
  ttlSeconds: number;
  expiresAt: string;
}> {
  const ttlSec = Number(process.env.PC_REALTIME_TTL_SECONDS ?? "1800");
  const effectiveTtl = Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec : 1800;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + effectiveTtl;

  const token = await new SignJWT({
    role: "authenticated",
    aud: "authenticated",
    pc_id: pcId,
    scope: "signal_readonly",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(pcId)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .sign(getSupabaseJwtSecret());

  return {
    token,
    ttlSeconds: effectiveTtl,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

export async function mintOwnerRealtimeToken(shopId: string): Promise<{
  token: string;
  channel: string;
  expiresAt: string;
}> {
  const ttlSec = Number(process.env.OWNER_REALTIME_TTL_SECONDS ?? "21600");
  const effectiveTtl = Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec : 21600;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + effectiveTtl;

  const token = await new SignJWT({
    role: "authenticated",
    aud: "authenticated",
    user_role: "OWNER",
    shop_id: shopId,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(shopId)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .sign(getSupabaseJwtSecret());

  return {
    token,
    channel: `shop:${shopId}`,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

export async function mintServiceRoleBroadcastJwt(): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  return new SignJWT({
    role: "service_role",
    iss: "supabase",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(nowSec)
    .setExpirationTime(nowSec + 60)
    .sign(getSupabaseJwtSecret());
}
