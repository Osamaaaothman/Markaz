import { test } from "node:test";
import assert from "node:assert/strict";
import { blockingWarnings } from "./approval-warnings.ts";

test("invoice preflight blockers prevent approval without locking the separate delivery", () => {
  const warningKeys = ["ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED", "ai.error.INSUFFICIENT_STOCK", "ai.error.CHECK_UNAVAILABLE"];
  assert.deepEqual(blockingWarnings({ warningKeys }, []), warningKeys);
  assert.deepEqual(blockingWarnings({ invoiceWarningKeys: warningKeys }, []), []);
});

test("a missing warehouse blocks even when the receipt also references an order", () => {
  const warningKeys = ["ai.warn.linesInvalid", "ai.error.DOCUMENT_NOT_FOUND", "ai.warn.warehouseRequired", "ai.error.WAREHOUSE_REQUIRED"];
  assert.deepEqual(blockingWarnings({ warningKeys }, ["order"]), ["ai.warn.warehouseRequired"]);
  assert.deepEqual(blockingWarnings({}, ["order"]), []);
});

test("lookup failures from unresolved references do not lock a dependent step", () => {
  const warningKeys = ["ai.warn.supplierNotFound", "ai.warn.linesInvalid", "ai.warn.warehouseRequired", "ai.error.WAREHOUSE_NOT_FOUND"];
  assert.deepEqual(blockingWarnings({ warningKeys }, ["parent"]), []);
  assert.deepEqual(blockingWarnings({ warningKeys }, []), warningKeys.slice(0, 3));
});

test("invalid inputs still need correction when a party is linked", () => {
  assert.deepEqual(blockingWarnings({ warningKeys: ["ai.error.INVALID_ARGUMENTS"] }, ["parent"]), ["ai.error.INVALID_ARGUMENTS"]);
  for (const code of ["TAX_CODE_REQUIRED", "DESCRIPTION_REQUIRED", "ACCOUNT_NOT_POSTABLE"]) {
    const warningKeys = ["ai.warn.customerNotFound", "ai.warn.linesInvalid", "ai.error." + code];
    assert.deepEqual(blockingWarnings({ warningKeys }, ["customer"]), ["ai.warn.linesInvalid"]);
  }
  const warningKeys = ["ai.warn.accountNotFound", "ai.error.ACCOUNT_INACTIVE"];
  assert.deepEqual(blockingWarnings({ warningKeys }, ["customer"]), ["ai.warn.accountNotFound"]);
});

test("financial errors block once per reason until an edit clears them", () => {
  const warningKeys = ["ai.warn.unbalanced", "ai.warn.duplicateInvoice", "ai.warn.priceVariance", "ai.warn.qtyExceedsReceived"];
  assert.deepEqual(blockingWarnings({ warningKeys: [...warningKeys, ...warningKeys] }, []), warningKeys);
  assert.deepEqual(blockingWarnings({ warningKeys: ["ai.warn.priceVarianceAccepted"] }, []), []);
});

test("advisories, changing document status and unfamiliar diagnostics do not prevent approval", () => {
  const warningKeys = ["ai.warn.fileNotFound", "ai.warn.totalsMismatch", "ai.warn.notOpen", "ai.warn.orderNeedsApproval", "ai.warn.other", "ai.error.OTHER"];
  assert.deepEqual(blockingWarnings({ warningKeys }, []), []);
});
