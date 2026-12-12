import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isUniqueViolation } from "./db-errors";

describe("isUniqueViolation", () => {
  it("detects top-level 23505 errors with and without constraint name", () => {
    const pgliteErr = { code: "23505", constraint: "pcs_shop_keypad_active_uniq" };
    assert.equal(isUniqueViolation(pgliteErr), true);
    assert.equal(isUniqueViolation(pgliteErr, "pcs_shop_keypad_active_uniq"), true);
    assert.equal(isUniqueViolation(pgliteErr, "other_constraint"), false);

    const pgJsErr = { code: "23505", constraint_name: "sales_ledger_shop_idempotency_uniq" };
    assert.equal(isUniqueViolation(pgJsErr, "sales_ledger_shop_idempotency_uniq"), true);

    const msgFallbackErr = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "customer_accounts_shop_username_lower_uniq"',
    };
    assert.equal(isUniqueViolation(msgFallbackErr, "customer_accounts_shop_username_lower_uniq"), true);
  });

  it("walks nested .cause chains up to depth 4 and stops beyond depth 4", () => {
    const depth4 = {
      cause: {
        cause: {
          cause: {
            cause: { code: "23505", constraint: "deep_uniq" },
          },
        },
      },
    };
    assert.equal(isUniqueViolation(depth4, "deep_uniq"), true);

    const depth5 = { cause: depth4 };
    assert.equal(isUniqueViolation(depth5, "deep_uniq"), false);
  });

  it("returns false for non-23505 errors and non-object inputs", () => {
    assert.equal(isUniqueViolation({ code: "23503", constraint: "fk_err" }), false);
    assert.equal(isUniqueViolation(new Error("boom")), false);
    assert.equal(isUniqueViolation(null), false);
    assert.equal(isUniqueViolation(undefined), false);
    assert.equal(isUniqueViolation("23505"), false);
  });
});
