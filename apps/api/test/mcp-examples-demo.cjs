"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

// Substitute IDs and codes discovered from this isolated tenant. All other sample fields are literal.
async function exerciseExamples({ app, client, db, companyId, parties, manual, call, day }) {
  const { AI_TOOLS } = require("../dist/ai/ai.tokens.js");
  const tools = app.get(AI_TOOLS);
  const examples = require("../dist/ai/mcp/examples.js").toolExamples;
  const listed = (await client.listTools()).tools;
  let tested = 0;
  for (const [name, cases] of Object.entries(examples)) {
    const tool = tools.find((t) => t.name === name);
    assert.deepEqual(listed.find((t) => t.name === name)._meta["com.markaz/inputExamples"], cases);
    for (const args of cases) assert.ok(tool.input.safeParse(args).success, name);
  }
  const bindings = new Map([
    ["00000000-0000-4000-8000-000000000101", parties.two.id],
    ["00000000-0000-4000-8000-000000000102", parties.one.id],
    ["00000000-0000-4000-8000-000000000301", manual.id],
    ["000003", manual.number],
  ]);
  const suffix = randomUUID();
  const expense = await db.account.findFirstOrThrow({
    where: { companyId, type: "EXPENSE", isActive: true, isPostable: true },
    orderBy: { code: "asc" },
  });
  bindings.set("6101", expense.code);
  bindings.set("restock-nov-25", suffix);
  bindings.set("V-17", suffix + "-exp");
  bindings.set("V-18", suffix + "-po");
  function bind(value) {
    if (Array.isArray(value)) return value.map(bind);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bind(v)]));
    return bindings.get(value) ?? value;
  }
  const invoke = async (name, args) => {
    const r = await call(name, bind(args));
    assert.ok(!r.error, name + " " + JSON.stringify(r.error));
    if (name === "salesInvoices_search" && r.nextCursor)
      bindings.set("cursor-from-previous-page", r.nextCursor);
    tested++;
    return r;
  };
  for (const name of [
    "parties_statement",
    "salesInvoices_search",
    "salesInvoices_get",
    "journalEntries_search",
    "accounting_reverseJournalEntry",
    "sales_createOrder",
  ])
    for (const args of examples[name]) await invoke(name, args);
  await invoke("purchasing_createOrder", examples.purchasing_createOrder[0]);
  const order = await invoke("purchasing_createOrder", examples.purchasing_createOrder[1]);
  const retry = await call("purchasing_createOrder", bind(examples.purchasing_createOrder[1]));
  assert.equal(retry.id, order.id);
  assert.equal(retry.replayed, true);
  const receipt = await call("purchasing_receiveOrder", {
    order: order.id,
    warehouseCode: "FIX-WH",
    documentDate: day,
  });
  assert.ok(receipt.id, JSON.stringify(receipt));
  const lines = await invoke(
    "purchasing_invoiceableLines",
    examples.purchasing_invoiceableLines[0],
  );
  bindings.set(
    "00000000-0000-4000-8000-000000000201",
    lines.find((l) => l.order === order.number).purchaseOrderLineId,
  );
  const expenseBill = await invoke(
    "purchasing_createSupplierInvoice",
    examples.purchasing_createSupplierInvoice[0],
  );
  const stockBill = await invoke(
    "purchasing_createSupplierInvoice",
    examples.purchasing_createSupplierInvoice[1],
  );
  bindings.set("SI-EXAMPLE-EXPENSE", expenseBill.id);
  bindings.set("SI-FY2026-000001", stockBill.id);
  for (const name of ["sales_createDebitNote", "purchasing_supplierDebitNote"])
    for (const args of examples[name]) await invoke(name, args);
  assert.equal(tested, Object.values(examples).flat().length);
  return { validatedAndExecuted: tested };
}
module.exports = { exerciseExamples };
