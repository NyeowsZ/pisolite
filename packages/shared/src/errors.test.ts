import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { API_ERROR_CODES, API_ERROR_HTTP_STATUS } from "./errors";

describe("errors", () => {
  it("maps every ApiErrorCode to a valid 4xx/5xx HTTP status", () => {
    const codes = Object.values(API_ERROR_CODES);
    assert.ok(codes.length > 0);
    for (const code of codes) {
      const status = API_ERROR_HTTP_STATUS[code];
      assert.equal(typeof status, "number", `Missing HTTP status for ${code}`);
      assert.ok(status >= 400 && status < 600, `Unexpected status ${status} for ${code}`);
    }
  });
});
