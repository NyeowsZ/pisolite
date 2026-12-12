import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError } from "../api-client";
import {
  formatLinkPcError,
  normalizePairCode,
  parseKeypadNumber,
  parsePairingQrPayload,
  validatePcLabel,
} from "../pc-link-utils";

describe("pc-link-utils", () => {
  describe("normalizePairCode", () => {
    it("trims, strips internal whitespace, and uppercases", () => {
      assert.equal(normalizePairCode("  abcd 1234 \n"), "ABCD1234");
      assert.equal(normalizePairCode("pc-01_xy"), "PC-01_XY");
    });
  });

  describe("parsePairingQrPayload", () => {
    it("parses JSON QR payloads with pair_code and optional label/keypad_number", () => {
      const res = parsePairingQrPayload(
        JSON.stringify({
          pair_code: "  ab12 cd34 ",
          label: "PC-01",
          keypad_number: 1,
        }),
      );
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.pairCode, "AB12CD34");
        assert.equal(res.source, "json");
        assert.equal(res.suggestedLabel, "PC-01");
        assert.equal(res.suggestedKeypadNumber, 1);
      }
    });

    it("supports alternate JSON keys (code, token, pairingCode)", () => {
      const r1 = parsePairingQrPayload('{"code":"xy99zz"}');
      assert.equal(r1.ok, true);
      if (r1.ok) assert.equal(r1.pairCode, "XY99ZZ");

      const r2 = parsePairingQrPayload('{"token":"tok_12345","name":"VIP-2"}');
      assert.equal(r2.ok, true);
      if (r2.ok) {
        assert.equal(r2.pairCode, "TOK_12345");
        assert.equal(r2.suggestedLabel, "VIP-2");
      }
    });

    it("rejects malformed JSON and JSON missing a pairing code", () => {
      const badJson = parsePairingQrPayload("{pair_code: bad}");
      assert.equal(badJson.ok, false);

      const missingCode = parsePairingQrPayload('{"label":"PC-01"}');
      assert.equal(missingCode.ok, false);
    });

    it("parses URL QR payloads with query parameters", () => {
      const res = parsePairingQrPayload(
        "pisolite://pair?pair_code=abcd-1234&label=PC-05&keypad_number=5",
      );
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.pairCode, "ABCD-1234");
        assert.equal(res.source, "url");
        assert.equal(res.suggestedLabel, "PC-05");
        assert.equal(res.suggestedKeypadNumber, 5);
      }

      const httpsRes = parsePairingQrPayload(
        "https://app.pisolite.com/pair?code=9988aabb",
      );
      assert.equal(httpsRes.ok, true);
      if (httpsRes.ok) {
        assert.equal(httpsRes.pairCode, "9988AABB");
        assert.equal(httpsRes.source, "url");
      }
    });

    it("parses path-based pairing URLs", () => {
      const res = parsePairingQrPayload("pisolite://pair/qwer5678");
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.pairCode, "QWER5678");
        assert.equal(res.source, "url");
      }
    });

    it("rejects URLs without a pairing code", () => {
      const res = parsePairingQrPayload("https://app.pisolite.com/pair");
      assert.equal(res.ok, false);
    });

    it("parses raw pairing codes with whitespace and case normalization", () => {
      const res = parsePairingQrPayload("  ef34 56gh  ");
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.pairCode, "EF3456GH");
        assert.equal(res.source, "raw");
      }
    });

    it("rejects empty, too-short, too-long, and invalid-character payloads", () => {
      assert.equal(parsePairingQrPayload("").ok, false);
      assert.equal(parsePairingQrPayload("   ").ok, false);
      assert.equal(parsePairingQrPayload("AB1").ok, false);
      assert.equal(parsePairingQrPayload("A".repeat(33)).ok, false);
      assert.equal(parsePairingQrPayload("ABCD!@#$").ok, false);
    });
  });

  describe("validatePcLabel", () => {
    it("accepts trimmed non-empty labels up to 40 chars", () => {
      const res = validatePcLabel("  PC-01  ");
      assert.equal(res.ok, true);
      if (res.ok) assert.equal(res.value, "PC-01");
    });

    it("rejects empty or >40-char labels", () => {
      assert.equal(validatePcLabel("").ok, false);
      assert.equal(validatePcLabel("   ").ok, false);
      assert.equal(validatePcLabel("X".repeat(41)).ok, false);
    });
  });

  describe("parseKeypadNumber", () => {
    it("returns null for empty input and valid integers for 1..999", () => {
      const empty = parseKeypadNumber("   ");
      assert.deepEqual(empty, { ok: true, value: null });

      const one = parseKeypadNumber("1");
      assert.deepEqual(one, { ok: true, value: 1 });

      const max = parseKeypadNumber("999");
      assert.deepEqual(max, { ok: true, value: 999 });
    });

    it("rejects 0, >999, decimals, and non-numeric strings", () => {
      assert.equal(parseKeypadNumber("0").ok, false);
      assert.equal(parseKeypadNumber("1000").ok, false);
      assert.equal(parseKeypadNumber("1.5").ok, false);
      assert.equal(parseKeypadNumber("PC1").ok, false);
    });
  });

  describe("formatLinkPcError", () => {
    it("maps known ApiError codes to user-friendly messages", () => {
      assert.match(
        formatLinkPcError(
          new ApiError({ status: 404, code: "NOT_FOUND", message: "not found" }),
        ),
        /Invalid or expired pairing code/i,
      );
      assert.match(
        formatLinkPcError(
          new ApiError({ status: 409, code: "CONFLICT", message: "conflict" }),
        ),
        /keypad number/i,
      );
      assert.match(
        formatLinkPcError(
          new ApiError({
            status: 409,
            code: "INVALID_STATE",
            message: "claimed",
          }),
        ),
        /already been used or expired/i,
      );
      assert.match(
        formatLinkPcError(
          new ApiError({ status: 401, code: "UNAUTHORIZED", message: "unauth" }),
        ),
        /session expired/i,
      );
    });

    it("handles generic Error and unknown values", () => {
      assert.equal(formatLinkPcError(new Error("Network down")), "Network down");
      assert.match(formatLinkPcError(null), /Could not link PC/i);
    });
  });
});
