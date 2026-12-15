import { test } from "node:test";
import assert from "node:assert/strict";
import { cameFrom, recordPath } from "./document-path.ts";

test("search lands on the exact master record or ledger, even for duplicate names", () => {
  assert.equal(recordPath({ kind: "party", id: "p1", partyKind: "EMPLOYEE" }), "/parties?view=p1&kind=EMPLOYEE");
  assert.equal(recordPath({ kind: "item", id: "i1" }), "/inventory/items?view=i1");
  assert.equal(recordPath({ kind: "account", id: "a1" }), "/accounting/account-statement?account=a1");
});

test("search uses real detail routes and dialog parameters, and skips unknown kinds", () => {
  for (const [kind, path] of Object.entries({
    journal_entry: "/accounting/journal-entries?view=",
    quotation: "/sales/quotations?view=",
    sales_order: "/sales/orders/",
    purchase_order: "/purchasing/orders/",
    sales_invoice: "/sales/invoices/",
    supplier_invoice: "/purchasing/invoices/",
    payment: "/payments/",
  }))
    assert.equal(recordPath({ kind, id: "A/B" }), path + "A%2FB");
  assert.equal(recordPath({ kind: "unknown", id: "x" }), null);
});

test("only explicit navigation markers request a history return", () => {
  assert.equal(cameFrom({ fromLedger: true }, "fromLedger"), true);
  assert.equal(cameFrom({ fromLedger: "true" }, "fromLedger"), false);
  assert.equal(cameFrom({ fromSearch: true }, "fromReport"), false);
  assert.equal(cameFrom(null, "fromSearch"), false);
});
