import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ownerAccountStatusSchema,
  ownerCreateAccountSchema,
  ownerGrantTimeSchema,
  ownerLinkPcSchema,
  ownerLoginSchema,
  ownerOfflineGrantsSyncSchema,
  ownerPcCommandSchema,
  ownerShopPatchSchema,
  ownerTransferPcSchema,
  pcHandshakeSchema,
  pcHeartbeatSchema,
  pcMemberChangePinSchema,
  pcMemberLoginSchema,
} from "./schemas/index";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("shared Zod schemas", () => {
  it("validates ownerLoginSchema and rejects empty fields", () => {
    assert.equal(ownerLoginSchema.safeParse({ username: "owner", password: "secret" }).success, true);
    assert.equal(ownerLoginSchema.safeParse({ username: "   ", password: "secret" }).success, false);
    assert.equal(ownerLoginSchema.safeParse({ username: "owner", password: "" }).success, false);
  });

  it("validates ownerShopPatchSchema recovery password min length and settings bounds", () => {
    assert.equal(
      ownerShopPatchSchema.safeParse({
        name: "Net Cafe",
        settings: { grace_minutes: 5, low_time_alert_minutes: 1, low_time_ping_enabled: true },
        recovery_password: "strong-password-123",
      }).success,
      true,
    );
    assert.equal(ownerShopPatchSchema.safeParse({ recovery_password: "short" }).success, false);
    assert.equal(ownerShopPatchSchema.safeParse({ settings: { grace_minutes: 0 } }).success, false);
  });

  it("validates ownerLinkPcSchema and keypad bounds", () => {
    assert.equal(
      ownerLinkPcSchema.safeParse({ pair_code: "ABCD1234", label: "PC-01", keypad_number: 1 }).success,
      true,
    );
    assert.equal(
      ownerLinkPcSchema.safeParse({ pair_code: "ABCD1234", label: "PC-01", keypad_number: 0 }).success,
      false,
    );
    assert.equal(ownerLinkPcSchema.safeParse({ pair_code: "AB", label: "PC-01" }).success, false);
  });

  it("validates ownerGrantTimeSchema allowing ₱0 promo grants but rejecting <=0 minutes or <0 pesos", () => {
    assert.equal(ownerGrantTimeSchema.safeParse({ minutes: 15, amount_pesos: 0 }).success, true);
    assert.equal(ownerGrantTimeSchema.safeParse({ minutes: 60, amount_pesos: 20, idempotency_key: "k1" }).success, true);
    assert.equal(ownerGrantTimeSchema.safeParse({ minutes: 0, amount_pesos: 10 }).success, false);
    assert.equal(ownerGrantTimeSchema.safeParse({ minutes: 15, amount_pesos: -5 }).success, false);
  });

  it("validates ownerTransferPcSchema and ownerPcCommandSchema", () => {
    assert.equal(ownerTransferPcSchema.safeParse({ to_pc_id: VALID_UUID }).success, true);
    assert.equal(ownerTransferPcSchema.safeParse({ to_pc_id: "not-a-uuid" }).success, false);

    assert.equal(ownerPcCommandSchema.safeParse({ action: "restart" }).success, true);
    assert.equal(ownerPcCommandSchema.safeParse({ action: "shutdown" }).success, true);
    assert.equal(ownerPcCommandSchema.safeParse({ action: "lock_now" }).success, false);
  });

  it("validates ownerOfflineGrantsSyncSchema requiring non-empty grants and positive amounts", () => {
    assert.equal(
      ownerOfflineGrantsSyncSchema.safeParse({
        grants: [
          {
            idempotency_key: "off-1",
            pc_id: VALID_UUID,
            amount_pesos: 20,
            minutes_granted: 60,
            granted_at: "2026-12-13T00:00:00.000Z",
          },
        ],
      }).success,
      true,
    );
    assert.equal(ownerOfflineGrantsSyncSchema.safeParse({ grants: [] }).success, false);
    assert.equal(
      ownerOfflineGrantsSyncSchema.safeParse({
        grants: [
          {
            idempotency_key: "off-1",
            pc_id: VALID_UUID,
            amount_pesos: 0,
            minutes_granted: 60,
            granted_at: "2026-12-13T00:00:00.000Z",
          },
        ],
      }).success,
      false,
    );
  });

  it("validates customer account username (3-32 safe chars) and PIN (4-8 numeric digits)", () => {
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "juan.dc_01", pin: "1234" }).success, true);
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "ab", pin: "1234" }).success, false);
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "bad user!", pin: "1234" }).success, false);
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "juan", pin: "123" }).success, false);
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "juan", pin: "123456789" }).success, false);
    assert.equal(ownerCreateAccountSchema.safeParse({ username: "juan", pin: "12ab" }).success, false);

    assert.equal(ownerAccountStatusSchema.safeParse({ status: "banned", ban_reason: "Unpaid" }).success, true);
    assert.equal(ownerAccountStatusSchema.safeParse({ status: "deleted" }).success, false);
  });

  it("validates PC handshake, heartbeat, member login, and change-pin schemas", () => {
    assert.equal(
      pcHandshakeSchema.safeParse({
        boot_id: VALID_UUID,
        local_state: "locked",
        pending_member_logout: { session_id: VALID_UUID, remaining_seconds: 120 },
      }).success,
      true,
    );
    assert.equal(
      pcHandshakeSchema.safeParse({ boot_id: "bad-uuid", local_state: "locked" }).success,
      false,
    );

    assert.equal(
      pcHeartbeatSchema.safeParse({ local_state: "active_guest", refresh_token: true }).success,
      true,
    );
    assert.equal(pcMemberLoginSchema.safeParse({ username: "juan", pin: "1234" }).success, true);
    assert.equal(
      pcMemberChangePinSchema.safeParse({ current_pin: "1234", new_pin: "567890" }).success,
      true,
    );
    assert.equal(
      pcMemberChangePinSchema.safeParse({ current_pin: "1234", new_pin: "abcd" }).success,
      false,
    );
  });
});
