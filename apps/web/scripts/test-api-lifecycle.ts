import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { jwtVerify } from "jose";
import { NextRequest } from "next/server";

// 1. Bootstrap process.env BEFORE importing DB or route handlers
process.env.USE_PGLITE = "true";
process.env.OWNER_USERNAME = "owner";
process.env.OWNER_PASSWORD = "test-owner-password";
process.env.OWNER_JWT_SECRET = "test-owner-jwt-secret-at-least-32-chars";
process.env.SERVER_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.REALTIME_ENABLED = "false";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_test_key";
process.env.SUPABASE_JWT_SECRET = "test-supabase-jwt-secret-at-least-32-chars";

import { db } from "../db/index";
import { runMigrations } from "../db/migrate";
import { runSeed } from "../db/seed";
import { customerAccounts, pcs, shops } from "../db/schema";

import { POST as ownerLogin } from "../app/api/owner/login/route";
import { POST as ownerRealtimeToken } from "../app/api/owner/realtime/token/route";
import { GET as ownerShopGet, PATCH as ownerShopPatch } from "../app/api/owner/shop/route";
import { GET as ownerPcsGet } from "../app/api/owner/pcs/route";
import { GET as ownerOfflineSecrets } from "../app/api/owner/pcs/offline-secrets/route";
import { POST as ownerLinkPc } from "../app/api/owner/pcs/link/route";
import { DELETE as ownerDeletePc, PATCH as ownerPatchPc } from "../app/api/owner/pcs/[pcId]/route";
import { POST as ownerGrantTime } from "../app/api/owner/pcs/[pcId]/time/route";
import { POST as ownerPausePc } from "../app/api/owner/pcs/[pcId]/pause/route";
import { POST as ownerTransferPc } from "../app/api/owner/pcs/[pcId]/transfer/route";
import { POST as ownerMaintenance } from "../app/api/owner/pcs/[pcId]/maintenance/route";
import { POST as ownerCommand } from "../app/api/owner/pcs/[pcId]/command/route";
import { POST as ownerOfflineSync } from "../app/api/owner/offline-grants/sync/route";
import { GET as ownerSalesGet } from "../app/api/owner/sales/route";
import { GET as ownerUsageGet } from "../app/api/owner/usage/route";
import { GET as ownerAccountsGet, POST as ownerAccountsPost } from "../app/api/owner/accounts/route";
import { POST as ownerAccountTopup } from "../app/api/owner/accounts/[accountId]/topup/route";
import { PATCH as ownerAccountStatus } from "../app/api/owner/accounts/[accountId]/status/route";

import { POST as pcPairInit } from "../app/api/pc/pair/init/route";
import { GET as pcPairStatus } from "../app/api/pc/pair/status/route";
import { POST as pcHandshake } from "../app/api/pc/handshake/route";
import { POST as pcSelftest } from "../app/api/pc/selftest/route";
import { POST as pcHeartbeat } from "../app/api/pc/heartbeat/route";
import { POST as pcMaintenanceExit } from "../app/api/pc/maintenance/exit/route";
import { GET as pcSessionGet } from "../app/api/pc/session/route";
import { GET as pcConfigGet } from "../app/api/pc/config/route";
import { GET as pcCommandsGet } from "../app/api/pc/commands/route";
import { POST as pcCommandAck } from "../app/api/pc/commands/[commandId]/ack/route";
import { POST as pcMemberLogin } from "../app/api/pc/member/login/route";
import { POST as pcMemberTransfer } from "../app/api/pc/member/transfer-confirm/route";
import { POST as pcMemberLogout } from "../app/api/pc/member/logout/route";
import { POST as pcMemberChangePin } from "../app/api/pc/member/change-pin/route";

function makeReq(
  path: string,
  opts?: {
    method?: string;
    body?: unknown;
    token?: string;
    deviceSecret?: string;
    headers?: Record<string, string>;
  },
) {
  const headers: Record<string, string> = {
    ...(opts?.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(opts?.token ? { authorization: `Bearer ${opts.token}` } : {}),
    ...(opts?.deviceSecret ? { "x-device-secret": opts.deviceSecret } : {}),
    ...(opts?.headers ?? {}),
  };
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: opts?.method ?? (opts?.body !== undefined ? "POST" : "GET"),
    headers,
    ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

describe("In-process Next.js API lifecycle (PGlite)", () => {
  const suffix = Date.now().toString().slice(-6);
  let ownerToken = "";
  let shopId = "";
  const createdPcIds: string[] = [];
  const createdAccountIds: string[] = [];

  before(async () => {
    await runMigrations();
    const shop = await runSeed();
    shopId = shop.id;
    // Ensure seeded shop has room for 2 test PCs
    await db
      .update(shops)
      .set({ maxActivePcs: 3 })
      .where(eq(shops.id, shopId));
  });

  after(async () => {
    for (const id of createdPcIds) {
      await db.delete(pcs).where(eq(pcs.id, id));
    }
    for (const id of createdAccountIds) {
      await db.delete(customerAccounts).where(eq(customerAccounts.id, id));
    }
  });

  it("1. Owner login, shop settings, and realtime/token 503/200 gate", async () => {
    const badRes = await ownerLogin(
      makeReq("/api/owner/login", {
        body: { username: "owner", password: "wrong" },
      }),
    );
    assert.equal(badRes.status, 401);

    const okRes = await ownerLogin(
      makeReq("/api/owner/login", {
        body: { username: "owner", password: "test-owner-password" },
      }),
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { token: string };
    assert.ok(okJson.token);
    ownerToken = okJson.token;

    // 401 unauthenticated realtime token
    const unauthRt = await ownerRealtimeToken(
      makeReq("/api/owner/realtime/token", { method: "POST" }),
    );
    assert.equal(unauthRt.status, 401);

    // 503 when REALTIME_ENABLED=false
    const disabledRt = await ownerRealtimeToken(
      makeReq("/api/owner/realtime/token", { method: "POST", token: ownerToken }),
    );
    assert.equal(disabledRt.status, 503);

    // 200 when REALTIME_ENABLED=true with valid JWT claims
    process.env.REALTIME_ENABLED = "true";
    try {
      const enabledRt = await ownerRealtimeToken(
        makeReq("/api/owner/realtime/token", { method: "POST", token: ownerToken }),
      );
      assert.equal(enabledRt.status, 200);
      const rtJson = (await enabledRt.json()) as { token: string; channel: string };
      assert.equal(rtJson.channel, `shop:${shopId}`);
      const verified = await jwtVerify(
        rtJson.token,
        new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET!),
      );
      assert.equal(verified.payload.user_role, "OWNER");
      assert.equal(verified.payload.shop_id, shopId);
    } finally {
      process.env.REALTIME_ENABLED = "false";
    }

    // Shop GET & PATCH
    const shopGet = await ownerShopGet(makeReq("/api/owner/shop", { token: ownerToken }));
    assert.equal(shopGet.status, 200);
    const shopPatch = await ownerShopPatch(
      makeReq("/api/owner/shop", {
        method: "PATCH",
        token: ownerToken,
        body: { recovery_password: "recovery-pass-123" },
      }),
    );
    assert.equal(shopPatch.status, 200);
    const shopPatchJson = (await shopPatch.json()) as { shop: { has_recovery_password: boolean } };
    assert.equal(shopPatchJson.shop.has_recovery_password, true);
  });

  it("2. Full QR pair, handshake, guest controls, maintenance, commands, member lifecycle, and unlink", async () => {
    // Pair PC-1
    const init1 = await (await pcPairInit(makeReq("/api/pc/pair/init", { method: "POST" }))).json() as {
      pair_code: string;
      claim_secret: string;
    };
    const badClaim = await pcPairStatus(
      makeReq(`/api/pc/pair/status?pair_code=${init1.pair_code}`, {
        headers: { "x-claim-secret": "wrong" },
      }),
    );
    assert.equal(badClaim.status, 401);

    const pendingRes = await pcPairStatus(
      makeReq(`/api/pc/pair/status?pair_code=${init1.pair_code}`, {
        headers: { "x-claim-secret": init1.claim_secret },
      }),
    );
    assert.equal((await pendingRes.json()).status, "pending");

    const link1Res = await ownerLinkPc(
      makeReq("/api/owner/pcs/link", {
        token: ownerToken,
        body: { pair_code: init1.pair_code, label: `PC-T1-${suffix}` },
      }),
    );
    assert.equal(link1Res.status, 201);
    const link1 = (await link1Res.json()) as { pc: { id: string } };
    createdPcIds.push(link1.pc.id);

    const claimed1 = (await (
      await pcPairStatus(
        makeReq(`/api/pc/pair/status?pair_code=${init1.pair_code}`, {
          headers: { "x-claim-secret": init1.claim_secret },
        }),
      )
    ).json()) as { status: string; device_secret: string; pc_id: string };
    assert.equal(claimed1.status, "linked");

    // Pair PC-2
    const init2 = (await (await pcPairInit(makeReq("/api/pc/pair/init", { method: "POST" }))).json()) as {
      pair_code: string;
      claim_secret: string;
    };
    const link2 = (await (
      await ownerLinkPc(
        makeReq("/api/owner/pcs/link", {
          token: ownerToken,
          body: { pair_code: init2.pair_code, label: `PC-T2-${suffix}` },
        }),
      )
    ).json()) as { pc: { id: string } };
    createdPcIds.push(link2.pc.id);
    const claimed2 = (await (
      await pcPairStatus(
        makeReq(`/api/pc/pair/status?pair_code=${init2.pair_code}`, {
          headers: { "x-claim-secret": init2.claim_secret },
        }),
      )
    ).json()) as { device_secret: string };

    // Handshake + selftest + config + offline-secrets
    const hs1 = await pcHandshake(
      makeReq("/api/pc/handshake", {
        deviceSecret: claimed1.device_secret,
        body: { boot_id: "11111111-1111-4111-8111-111111111111", local_state: "locked" },
      }),
    );
    assert.equal(hs1.status, 200);
    await pcHandshake(
      makeReq("/api/pc/handshake", {
        deviceSecret: claimed2.device_secret,
        body: { boot_id: "22222222-2222-4222-8222-222222222222", local_state: "locked" },
      }),
    );

    assert.equal(
      (await pcSelftest(makeReq("/api/pc/selftest", { method: "POST", deviceSecret: claimed1.device_secret }))).status,
      200,
    );
    assert.equal(
      (await pcConfigGet(makeReq("/api/pc/config", { deviceSecret: claimed1.device_secret }))).status,
      200,
    );
    assert.equal(
      (await ownerOfflineSecrets(makeReq("/api/owner/pcs/offline-secrets", { token: ownerToken }))).status,
      200,
    );

    // Patch PC label
    assert.equal(
      (
        await ownerPatchPc(
          makeReq(`/api/owner/pcs/${link1.pc.id}`, {
            method: "PATCH",
            token: ownerToken,
            body: { label: `PC-T1-RENAMED-${suffix}` },
          }),
          { params: Promise.resolve({ pcId: link1.pc.id }) },
        )
      ).status,
      200,
    );

    // Grant guest time -> check PC session -> pause -> transfer -> maintenance -> exit
    const grantRes = await ownerGrantTime(
      makeReq(`/api/owner/pcs/${link1.pc.id}/time`, {
        token: ownerToken,
        body: { minutes: 30, amount_pesos: 10 },
      }),
      { params: Promise.resolve({ pcId: link1.pc.id }) },
    );
    assert.equal(grantRes.status, 200);

    const pcSess = (await (
      await pcSessionGet(makeReq("/api/pc/session", { deviceSecret: claimed1.device_secret }))
    ).json()) as { session: { status: string } | null };
    assert.equal(pcSess.session?.status, "active");

    assert.equal(
      (
        await ownerPausePc(
          makeReq(`/api/owner/pcs/${link1.pc.id}/pause`, {
            token: ownerToken,
            body: { paused: true },
          }),
          { params: Promise.resolve({ pcId: link1.pc.id }) },
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await ownerTransferPc(
          makeReq(`/api/owner/pcs/${link1.pc.id}/transfer`, {
            token: ownerToken,
            body: { to_pc_id: link2.pc.id },
          }),
          { params: Promise.resolve({ pcId: link1.pc.id }) },
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await ownerMaintenance(
          makeReq(`/api/owner/pcs/${link2.pc.id}/maintenance`, {
            token: ownerToken,
            body: { enabled: true },
          }),
          { params: Promise.resolve({ pcId: link2.pc.id }) },
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await pcMaintenanceExit(
          makeReq("/api/pc/maintenance/exit", {
            method: "POST",
            deviceSecret: claimed2.device_secret,
          }),
        )
      ).status,
      200,
    );

    // Command + ack
    const cmdRes = await ownerCommand(
      makeReq(`/api/owner/pcs/${link1.pc.id}/command`, {
        token: ownerToken,
        body: { action: "restart" },
      }),
      { params: Promise.resolve({ pcId: link1.pc.id }) },
    );
    assert.equal(cmdRes.status, 201);
    const cmdsJson = (await (
      await pcCommandsGet(makeReq("/api/pc/commands", { deviceSecret: claimed1.device_secret }))
    ).json()) as { commands: Array<{ id: string }> };
    assert.equal(cmdsJson.commands.length, 1);

    assert.equal(
      (
        await pcCommandAck(
          makeReq(`/api/pc/commands/${cmdsJson.commands[0]!.id}/ack`, {
            method: "POST",
            deviceSecret: claimed1.device_secret,
          }),
          { params: Promise.resolve({ commandId: cmdsJson.commands[0]!.id }) },
        )
      ).status,
      200,
    );

    // Heartbeat, offline sync, sales, usage, dashboard GET
    assert.equal(
      (
        await pcHeartbeat(
          makeReq("/api/pc/heartbeat", {
            deviceSecret: claimed1.device_secret,
            body: { local_state: "locked" },
          }),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await ownerOfflineSync(
          makeReq("/api/owner/offline-grants/sync", {
            token: ownerToken,
            body: {
              grants: [
                {
                  idempotency_key: `off-${suffix}`,
                  pc_id: link1.pc.id,
                  amount_pesos: 20,
                  minutes_granted: 60,
                  granted_at: new Date().toISOString(),
                },
              ],
            },
          }),
        )
      ).status,
      200,
    );
    assert.equal((await ownerSalesGet(makeReq("/api/owner/sales", { token: ownerToken }))).status, 200);
    assert.equal((await ownerUsageGet(makeReq("/api/owner/usage", { token: ownerToken }))).status, 200);
    assert.equal((await ownerPcsGet(makeReq("/api/owner/pcs", { token: ownerToken }))).status, 200);

    // Customer account lifecycle
    const acctRes = await ownerAccountsPost(
      makeReq("/api/owner/accounts", {
        token: ownerToken,
        body: {
          username: `member_${suffix}`,
          pin: "1234",
          initial_minutes: 30,
          amount_pesos: 10,
        },
      }),
    );
    assert.equal(acctRes.status, 201);
    const acct = (await acctRes.json()) as { account: { id: string; username: string } };
    createdAccountIds.push(acct.account.id);

    assert.equal(
      (
        await ownerAccountTopup(
          makeReq(`/api/owner/accounts/${acct.account.id}/topup`, {
            token: ownerToken,
            body: { minutes: 15, amount_pesos: 5 },
          }),
          { params: Promise.resolve({ accountId: acct.account.id }) },
        )
      ).status,
      200,
    );

    // Member login on PC-1 -> conflict on PC-2 -> transfer-confirm -> change-pin -> logout -> ban
    assert.equal(
      (
        await pcMemberLogin(
          makeReq("/api/pc/member/login", {
            deviceSecret: claimed1.device_secret,
            body: { username: acct.account.username, pin: "1234" },
          }),
        )
      ).status,
      200,
    );

    const conflictRes = await pcMemberLogin(
      makeReq("/api/pc/member/login", {
        deviceSecret: claimed2.device_secret,
        body: { username: acct.account.username, pin: "1234" },
      }),
    );
    assert.equal(conflictRes.status, 409);

    assert.equal(
      (
        await pcMemberTransfer(
          makeReq("/api/pc/member/transfer-confirm", {
            deviceSecret: claimed2.device_secret,
            body: { username: acct.account.username, pin: "1234" },
          }),
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await pcMemberChangePin(
          makeReq("/api/pc/member/change-pin", {
            deviceSecret: claimed2.device_secret,
            body: { current_pin: "1234", new_pin: "5678" },
          }),
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await pcMemberLogout(
          makeReq("/api/pc/member/logout", {
            deviceSecret: claimed2.device_secret,
            body: {},
          }),
        )
      ).status,
      200,
    );

    assert.equal(
      (
        await ownerAccountStatus(
          makeReq(`/api/owner/accounts/${acct.account.id}/status`, {
            method: "PATCH",
            token: ownerToken,
            body: { status: "banned", ban_reason: "Test ban" },
          }),
          { params: Promise.resolve({ accountId: acct.account.id }) },
        )
      ).status,
      200,
    );

    const bannedLogin = await pcMemberLogin(
      makeReq("/api/pc/member/login", {
        deviceSecret: claimed2.device_secret,
        body: { username: acct.account.username, pin: "5678" },
      }),
    );
    assert.equal(bannedLogin.status, 403);
    assert.equal((await ownerAccountsGet(makeReq("/api/owner/accounts", { token: ownerToken }))).status, 200);

    // Unlink PC-1 -> 401 DEVICE_UNLINKED
    assert.equal(
      (
        await ownerDeletePc(
          makeReq(`/api/owner/pcs/${link1.pc.id}`, {
            method: "DELETE",
            token: ownerToken,
          }),
          { params: Promise.resolve({ pcId: link1.pc.id }) },
        )
      ).status,
      200,
    );
    const unlinkedRes = await pcSessionGet(
      makeReq("/api/pc/session", { deviceSecret: claimed1.device_secret }),
    );
    assert.equal(unlinkedRes.status, 401);
  });
});
