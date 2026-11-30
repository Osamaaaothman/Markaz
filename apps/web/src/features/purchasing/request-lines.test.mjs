import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvalIssue,
  linkedQuantitiesExceedRemaining,
  parseQuantity,
  requestLinesForOrder,
  trimQuantity,
} from "./request-lines.ts";

test("copies only what still remains on the request, trims padding and keeps the line link", () => {
  const lines = [
    { id: "a", itemId: "i-a", remainingQuantity: "100.0000" },
    { id: "b", itemId: "i-b", remainingQuantity: "0.0500" },
    { id: "c", itemId: "i-c", remainingQuantity: "0.0000" },
  ];
  assert.deepEqual(requestLinesForOrder(lines, "vat"), [
    { itemId: "i-a", quantity: "100", unitPrice: "", taxCodeId: "vat", purchaseRequestLineId: "a" },
    { itemId: "i-b", quantity: "0.05", unitPrice: "", taxCodeId: "vat", purchaseRequestLineId: "b" },
  ]);
  assert.equal(lines[0].remainingQuantity, "100.0000");
});

test("parses quantities to a 10,000-scaled integer without floating point", () => {
  assert.equal(parseQuantity("1"), 10000n);
  assert.equal(parseQuantity("80.0000"), 800000n);
  assert.equal(parseQuantity("0.05"), 500n);
  assert.equal(parseQuantity("0.0001"), 1n);
  assert.equal(parseQuantity("999999999999999.9999"), 9999999999999999999n);
  assert.equal(parseQuantity("abc"), null);
  assert.equal(parseQuantity("1.00001"), null);
  assert.equal(parseQuantity("-1"), null);
});

test("trims decimal padding only", () => {
  assert.equal(trimQuantity("80.0000"), "80");
  assert.equal(trimQuantity("0.0500"), "0.05");
  assert.equal(trimQuantity("100"), "100");
  assert.equal(trimQuantity("0.0000"), "0");
});

test("validates an approval: valid decimals, up to the requested quantity, at least one above zero", () => {
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "80" }]), null);
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "0" }, { requested: "5", approved: "1" }]), null);
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "80.0001" }]), "overRequested");
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "eighty" }]), "notNumber");
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "" }]), "notNumber");
  assert.equal(approvalIssue([{ requested: "80.0000", approved: "0" }]), "nothingApproved");
});

test("detects rows linked to one request line that add up to more than its remaining quantity", () => {
  const remaining = new Map([
    ["a", "5.0000"],
    ["b", "2.0000"],
  ]);
  assert.equal(linkedQuantitiesExceedRemaining([{ purchaseRequestLineId: "a", quantity: "3" }, { purchaseRequestLineId: "a", quantity: "2" }], remaining), false);
  assert.equal(linkedQuantitiesExceedRemaining([{ purchaseRequestLineId: "a", quantity: "3" }, { purchaseRequestLineId: "a", quantity: "2.0001" }], remaining), true);
  assert.equal(linkedQuantitiesExceedRemaining([{ purchaseRequestLineId: "b", quantity: "1" }], remaining), false);
  // A row with no link is never counted against a request line.
  assert.equal(linkedQuantitiesExceedRemaining([{ quantity: "1000" }], remaining), false);
  assert.equal(linkedQuantitiesExceedRemaining([{ purchaseRequestLineId: "", quantity: "1000" }], remaining), false);
});
