import { test } from "node:test";
import assert from "node:assert/strict";
import { stockAvailability } from "./stock-availability.ts";
test("duplicates are accumulated exactly and warehouses are independent", () => {
  const lines = [
    { itemId: "a", warehouseId: "one", quantity: "0.1" },
    { itemId: "a", warehouseId: "one", quantity: "0.2" },
    { itemId: "a", warehouseId: "two", quantity: "2" },
  ];
  const stock = [
    { itemId: "a", warehouseId: "one", quantity: "0.3" },
    { itemId: "a", warehouseId: "two", quantity: "1" },
  ];
  assert.deepEqual(
    stockAvailability(lines, stock).map((s) => s.exceeded),
    [false, false, true],
  );
  lines[1].quantity = "0.2001";
  assert.deepEqual(
    stockAvailability(lines, stock).map((s) => s.exceeded),
    [true, true, true],
  );
});
test("unloaded stock is unknown, absent stock after loading is zero; service lines are unrestricted", () => {
  const lines = [
    { itemId: "a", warehouseId: "one", quantity: "1" },
    { itemId: "", warehouseId: "one", quantity: "999" },
  ];
  assert.equal(stockAvailability(lines, undefined)[0].onHand, null);
  assert.deepEqual(
    stockAvailability(lines, []).map((s) => s.exceeded),
    [true, false],
  );
});

test("quotations aggregate stock across warehouses, including negative balances and duplicate lines", () => {
  const lines = [
    { itemId: "a", warehouseId: "", quantity: "2" },
    { itemId: "a", warehouseId: "", quantity: "3" },
  ];
  const balances = [
    { itemId: "a", warehouseId: "one", quantity: "8" },
    { itemId: "a", warehouseId: "two", quantity: "-4" },
    { itemId: "b", warehouseId: "one", quantity: "999" },
  ];
  assert.deepEqual(stockAvailability(lines, balances, "company"), [
    { onHand: "4.0000", remaining: "-1.0000", exceeded: true },
    { onHand: "4.0000", remaining: "-1.0000", exceeded: true },
  ]);
  assert.equal(stockAvailability(lines, undefined, "company")[0].onHand, null);
});

test("cartons, boxes and pieces consume the same warehouse balance", () => {
  const item = {itemId:"wire",warehouseId:"store"};
  const lines = [{ ...item,quantity:"3",unitFactor:"100" },{...item,quantity:"5"}];
  const balances = [{ ...item,quantity:"2000"}];
  assert.equal(stockAvailability(lines,balances)[0].remaining,"1695.0000");
  assert.equal(stockAvailability([...lines,{...item,quantity:"2",unitFactor:"1000"}],balances)[0].exceeded,true);
});
