import assert from "node:assert/strict";
import { test } from "node:test";
import { addToCart, matchScan, searchItems } from "./pos-cart.ts";

const item = (over) => ({ id: "a", code: "12345", name: "Dates", nameAr: "تمر", category: "food", isFavourite: false, barcodes: ["628"], isActive: true, ...over });

test("a repeated scan adds to the same line without float drift", () => {
  let lines = addToCart([], "a", "0.1");
  lines = addToCart(lines, "a", "0.2");
  assert.deepEqual(lines, [{ itemId: "a", quantity: "0.3" }]);
});

test("a discounted line is not merged into", () => {
  const lines = addToCart([{ itemId: "a", quantity: "1", discountPercent: "5" }], "a");
  assert.equal(lines.length, 2);
});

test("scale labels carry weight or price", () => {
  const items = [item({})];
  // 21 + 12345 + 01500 + check digit
  const body = "211234501500";
  const sum = [...body].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  const code = body + String((10 - (sum % 10)) % 10);
  const rule = { prefix: "21", itemDigits: 5, valueDigits: 5, decimals: 3, value: "WEIGHT" };
  assert.equal(matchScan(code, items, [rule]).quantity, "1.5");
  assert.equal(matchScan(code, items, [{ ...rule, decimals: 2, value: "PRICE" }]).unitPriceOverride, "15.00");
  assert.equal(matchScan(body + "x", items, [rule]), null);
});

test("search matches Arabic names and hides inactive items", () => {
  assert.equal(searchItems([item({}), item({ id: "b", isActive: false })], "تمر", null).length, 1);
});

test("a disabled product cannot be sold by scanning its barcode or code", () => {
  for (const query of ["628", "12345"]) {
    assert.equal(matchScan(query, [item({ isActive: false })], []), null);
  }
});
