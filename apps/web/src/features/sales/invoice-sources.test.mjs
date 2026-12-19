import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceSourceLines, exceedsSource, noteBalanceAfterInvoice, remainingQuantity, sourceTotals } from "./invoice-sources.ts";

const order = {
  number: "SO1", currency: "SAR", status: "OPEN",
  lines: [{ id: "L", itemId: "A", quantity: "100", unitPrice: "10.0000", unitName: "box", unitFactor: "100", taxCodeId: "standard", deliveredQuantity: "70", invoicedQuantity: "0" }],
};
const note = (id, quantity, billed = "0") => ({
  id, number: id, warehouseId: id + "-warehouse",
  billingLines: [{ salesOrderLineId: "L", deliveredQuantity: quantity, invoicedQuantity: billed, remainingQuantity: remainingQuantity(quantity, billed) }],
});

test("order, individual and combined deliveries retain source price, unit and warehouse", () => {
  const one = note("one", "40");
  const two = note("two", "30");
  assert.equal(invoiceSourceLines(order, [])[0].quantity, "100");
  assert.equal(invoiceSourceLines(order, [one])[0].quantity, "40");
  const rows = invoiceSourceLines(order, [one, two]);
  assert.deepEqual(rows.map((l) => [l.quantity, l.unitPrice, l.unitName, l.unitFactor, l.warehouseId, l.goodsDeliveryNoteId]),
    [["40", "10", "box", "100", "one-warehouse", "one"], ["30", "10", "box", "100", "two-warehouse", "two"]]);
  const partial = { ...rows[0], quantity: "12.0001" };
  assert.equal(invoiceSourceLines(order, [one, two], [partial])[0].quantity, "12.0001");
  assert.equal(exceedsSource({ ...rows[0], quantity: "40.0001" }, sourceTotals(rows)), true);
  assert.equal(remainingQuantity("999999999999999.9999", "999999999999999.9998"), "0.0001");
});

test("prior direct billing reduces the shared delivery balance, never the order price", () => {
  const partialOrder = { ...order, lines: [{ ...order.lines[0], invoicedQuantity: "45" }] };
  const rows = invoiceSourceLines(partialOrder, [note("one", "40", "25"), note("two", "30")]);
  assert.deepEqual(rows.map((l) => l.quantity), ["15", "10"]);
  assert.equal(exceedsSource(rows[0], sourceTotals(rows)), false);
  assert.equal(noteBalanceAfterInvoice(rows[1].source, rows[1].quantity, sourceTotals(rows).get("L")), "0");
  assert.equal(exceedsSource(rows[0], sourceTotals([rows[0], { ...rows[1], quantity: "10.0001" }])), true);
  assert.equal(invoiceSourceLines(partialOrder, [note("one", "40", "40")]).length, 0);
  assert.equal(invoiceSourceLines(partialOrder, [])[0].quantity, "55");
});
