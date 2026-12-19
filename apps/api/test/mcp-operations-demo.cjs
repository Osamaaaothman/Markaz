"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Prisma } = require("@erp/db");

async function operations({ db, companyId, call, client, parties, now }) {
  const date = now.toISOString().slice(0, 10);
  const scope = { companyId, isActive: true, isPostable: true };
  const account = async (type, index = 0) =>
    db.account.findFirstOrThrow({
      where: { ...scope, type },
      orderBy: { code: "asc" },
      skip: index,
    });
  const [inventory, bank, asset, accum, expense, payable, revenue, grni] = await Promise.all([
    account("ASSET"),
    account("ASSET", 1),
    account("ASSET", 2),
    account("ASSET", 3),
    account("EXPENSE"),
    account("LIABILITY"),
    account("REVENUE"),
    account("LIABILITY", 1),
  ]);
  for (const [key, a] of Object.entries({
    INVENTORY: inventory,
    GRNI: grni,
    ACCOUNTS_PAYABLE: payable,
    PURCHASE_PRICE_VARIANCE: expense,
    VAT_INPUT: inventory,
    VAT_OUTPUT: payable,
    SALES_REVENUE: revenue,
    ACCOUNTS_RECEIVABLE: bank,
    COST_OF_GOODS_SOLD: expense,
  })) {
    await db.accountMapping.upsert({
      where: { companyId_key: { companyId, key } },
      create: { id: randomUUID(), companyId, key, accountId: a.id },
      update: {},
    });
  }
  const upsertCode = (delegate, code, fields) =>
    delegate.upsert({
      where: { companyId_code: { companyId, code } },
      create: { id: randomUUID(), companyId, code, ...fields },
      update: {},
    });
  await upsertCode(db.warehouse, "FIX-WH", { ref: "WAREHOUSE-FIX", name: "Test warehouse" });
  const item = await upsertCode(db.item, "FIX-ITEM", {
    ref: "ITEM-FIX",
    name: "Test stock",
    unit: "PCS",
  });
  await upsertCode(db.costCenter, "FIX-CC", { name: "Testing", kind: "PROJECT" });
  await upsertCode(db.fixedAssetCategory, "FIX-EQ", {
    name: "Test equipment",
    numberPrefix: "TE",
    defaultUsefulLifeMonths: 12,
    assetAccountId: asset.id,
    accumulatedDepreciationAccountId: accum.id,
    depreciationExpenseAccountId: expense.id,
  });
  await db.approvalPolicy.upsert({
    where: { companyId_subjectType: { companyId, subjectType: "purchase_order" } },
    create: {
      id: randomUUID(),
      companyId,
      subjectType: "purchase_order",
      thresholdAmount: "100",
      currency: "SAR",
    },
    update: {},
  });
  const use = async (name, args) => {
    const r = await call(name, args);
    assert.ok(!r.error, name + " " + JSON.stringify(r.error));
    return r;
  };
  const suffix = randomUUID();
  const supplierId = parties.two.id,
    customerId = parties.one.id,
    warehouseCode = "FIX-WH";
  const lines = [{ itemCode: item.code, quantity: "4", unitPrice: "30", taxCode: "FIX-TAX" }];
  const po = { supplierId, warehouseCode, lines, orderDate: date, operationKey: suffix };
  const orders = await Promise.all([
    use("purchasing_createOrder", po),
    use("purchasing_createOrder", po),
  ]);
  assert.equal(orders[0].id, orders[1].id);
  assert.deepEqual(orders.map((r) => r.replayed).sort(), [false, true]);
  assert.equal((await use("purchasing_createOrder", po)).id, orders[0].id);
  assert.match(
    JSON.stringify((await call("purchasing_createOrder", { ...po, notes: "different" })).error),
    /CONFLICT/,
  );
  await use("purchasing_cancelOrder", { order: orders[0].id });
  const fresh = await use("purchasing_createOrder", { ...po, operationKey: suffix + "-2" });
  assert.notEqual(fresh.id, orders[0].id);
  assert.equal(fresh.status, "PENDING_APPROVAL");
  await use("purchasing_approveOrder", { order: fresh.id });
  const received = await use("purchasing_receiveOrder", {
    order: fresh.id,
    warehouseCode,
    documentDate: date,
  });
  assert.ok(received.id);
  const eligible = await use("purchasing_invoiceableLines", { supplierId });
  const line = eligible.find((l) => l.order === fresh.number);
  assert.ok(line);
  // Resume from the receipt's persisted ID. No second call to receive is needed.
  const receipts = await use("goodsReceipts_search", { query: received.goodsReceipt });
  assert.ok(receipts.some((r) => r.number === received.goodsReceipt));
  const invoice = await use("purchasing_createSupplierInvoice", {
    supplierId,
    supplierInvoiceNumber: suffix,
    invoiceDate: date,
    lines: [
      {
        kind: "PO_LINE",
        purchaseOrderLineId: line.purchaseOrderLineId,
        quantity: "4",
        unitPrice: "30",
        taxCode: "FIX-TAX",
      },
    ],
  });
  assert.equal(
    (await use("purchasing_invoiceableLines", { supplierId })).filter(
      (l) => l.order === fresh.number,
    ).length,
    0,
  );
  const receivedNote = await use("purchasing_supplierDebitNote", {
    invoice: invoice.id,
    date,
    lines: [{ itemCode: item.code, quantity: "1" }],
  });
  assert.match(
    JSON.stringify(
      (
        await call("purchasing_supplierDebitNote", {
          invoice: invoice.id,
          date,
          lines: [{ itemCode: item.code, quantity: "4" }],
        })
      ).error,
    ),
    /OVER_RETURN|remaining invoice quantity/,
  );
  const expenseInvoice = await use("purchasing_createSupplierInvoice", {
    supplierId,
    supplierInvoiceNumber: suffix + "-exp",
    invoiceDate: date,
    lines: [
      {
        kind: "EXPENSE",
        accountCode: expense.code,
        description: "Service",
        quantity: "2",
        unitPrice: "10",
        taxCode: "FIX-TAX",
      },
    ],
  });
  const expenseNote = await use("purchasing_supplierDebitNote", {
    invoice: expenseInvoice.id,
    date,
    lines: [{ description: "Service", quantity: "1" }],
  });
  assert.equal(
    (await use("inventory_stockMovements", { sourceDocumentId: receivedNote.id })).length,
    1,
  );
  assert.deepEqual(await use("inventory_stockMovements", { sourceDocumentId: expenseNote.id }), []);
  const note = await db.supplierInvoice.findUniqueOrThrow({ where: { id: receivedNote.id } });
  const noteJournal = await use("journalEntries_search", { id: note.journalEntryId });
  assert.equal(noteJournal[0].total, "30.00");
  assert.equal(
    await db.stockMovement.count({ where: { companyId, sourceDocumentId: expenseNote.id } }),
    0,
  );
  const supplier = await use("parties_statement", { party: supplierId, from: date, to: date });
  assert.ok(supplier.lastLines.some((l) => l.id === receivedNote.id && l.settlement === "30.00"));
  assert.ok(supplier.lastLines.some((l) => l.id === expenseNote.id && l.settlement === "10.00"));
  const independent = await require("../scripts/reconcile-mcp-supplier.cjs").reconcileSupplier(
    client,
    supplierId,
    date,
  );
  assert.ok(independent.complete, JSON.stringify(independent));
  assert.equal(independent.difference, "0.0000");
  const { purchaseThroughMcp } = require("../scripts/purchase-through-mcp.cjs");
  const runKey = suffix + "-resume";
  const oneLine = { ...lines[0], quantity: "1" };
  const intent = {
    order: { supplierId, warehouseCode, operationKey: runKey, lines: [oneLine] },
    receipt: { warehouseCode, documentDate: date },
    invoice: { supplierInvoiceNumber: runKey, invoiceDate: date, lines: [oneLine] },
  };
  let checkpoint;
  const storage = {
    load: async () => structuredClone(checkpoint),
    save: async (state) => {
      checkpoint = structuredClone(state);
    },
  };
  const paused = await purchaseThroughMcp(client, intent, { ...storage, stopAfter: "receipt" });
  assert.equal(paused.state.lastCompletedStep, "receipt", JSON.stringify(paused));
  assert.ok(paused.state.receipt.id);
  const resumed = await purchaseThroughMcp(client, intent, storage);
  assert.ok(resumed.complete, JSON.stringify(resumed));
  const completed = await purchaseThroughMcp(client, intent, storage);
  assert.equal(completed.state.invoice.id, resumed.state.invoice.id);
  assert.equal(
    await db.goodsReceipt.count({ where: { companyId, purchaseOrderId: paused.state.order.id } }),
    1,
  );
  assert.equal(
    await db.supplierInvoice.count({
      where: { companyId, supplierId, supplierInvoiceNumber: runKey },
    }),
    1,
  );
  const receiptRetry = await use("purchasing_receiveOrder", {
    ...intent.receipt,
    order: paused.state.order.id,
    operationKey: runKey,
  });
  assert.equal(receiptRetry.id, paused.state.receipt.id);
  const billRetry = await use("purchasing_createSupplierInvoice", resumed.state.billArguments);
  assert.equal(billRetry.id, resumed.state.invoice.id);
  const so = { customerId, orderDate: date, operationKey: suffix, lines };
  const sales = await Promise.all([use("sales_createOrder", so), use("sales_createOrder", so)]);
  assert.deepEqual(sales.map((r) => r.replayed).sort(), [false, true]);
  assert.equal(sales[0].id, sales[1].id);
  assert.match(
    JSON.stringify((await call("sales_createOrder", { ...so, notes: "different" })).error),
    /CONFLICT/,
  );
  await use("sales_cancelOrder", { order: sales[0].id });
  const newSale = await use("sales_createOrder", { ...so, operationKey: suffix + "-2" });
  assert.notEqual(newSale.id, sales[0].id);
  const stock = async () => {
    const result = await use("inventory_stockLevels", { query: item.code });
    return result.rows.find((r) => r.code === item.code);
  };
  const before = await stock();
  const delivered = await use("sales_createDeliveryNote", {
    order: newSale.id,
    deliveryDate: date,
    lines: [{ itemCode: item.code, quantity: "1" }],
  });
  assert.equal(delivered.stockEffect, "NONE");
  assert.deepEqual(await stock(), before);
  const billed = await use("sales_createInvoice", {
    customerId,
    invoiceDate: date,
    order: newSale.id,
    warehouseCode,
    lines: [{ ...lines[0], quantity: "1" }],
  });
  assert.equal(billed.movementIds.length, 1);
  assert.deepEqual(
    (await use("inventory_stockMovements", { sourceDocumentId: billed.id })).map((r) => r.id),
    billed.movementIds,
  );
  assert.deepEqual(await use("inventory_stockMovements", { sourceDocumentId: delivered.id }), []);
  const after = await stock();
  assert.ok(new Prisma.Decimal(before.quantity).sub(after.quantity).eq(1));
  assert.ok(new Prisma.Decimal(before.value).sub(after.value).eq(30));
  const categories = await use("assets_categories", {});
  assert.ok(categories.some((c) => c.code === "FIX-EQ"));
  assert.ok((await use("costCenters_list", {})).some((c) => c.code === "FIX-CC"));
  let fixed = await db.fixedAsset.findFirst({ where: { companyId, name: "Fixture machine" } });
  if (!fixed) {
    const monthStart = date.slice(0, 7) + "-01";
    const draft = await use("assets_create", {
      categoryCode: "FIX-EQ",
      name: "Fixture machine",
      acquisitionDate: monthStart,
      inServiceDate: monthStart,
      acquisitionCost: "1200",
    });
    await use("assets_capitalize", { asset: draft.id, sourceAccountCode: bank.code });
    await use("assets_depreciationRun", {
      periodYear: now.getUTCFullYear(),
      periodMonth: now.getUTCMonth() + 1,
    });
    fixed = await db.fixedAsset.findUniqueOrThrow({ where: { id: draft.id } });
  }
  const repeat = await call("assets_depreciationRun", {
    periodYear: now.getUTCFullYear(),
    periodMonth: now.getUTCMonth() + 1,
  });
  assert.match(JSON.stringify(repeat.error), /RUN_EXISTS|already been depreciated/);
  const register = (await use("fixedAssets_search", { query: fixed.number }))[0];
  const year = now.getUTCFullYear(),
    month = now.getUTCMonth();
  const start = Date.UTC(year, month, 1);
  const charge = new Prisma.Decimal(1200)
    .times(Date.UTC(year, month + 1, 1) - start)
    .div(Date.UTC(year + 1, month, 1) - start)
    .toDecimalPlaces(2);
  assert.equal(register.netBookValue, new Prisma.Decimal(1200).minus(charge).toFixed(2));
  const run = await db.depreciationRun.findFirstOrThrow({
    where: { companyId, periodYear: now.getUTCFullYear(), periodMonth: now.getUTCMonth() + 1 },
  });
  assert.equal(
    (await use("journalEntries_search", { id: run.journalEntryId }))[0].total,
    charge.toFixed(2),
  );
  const employee = await db.employee.upsert({
    where: { companyId_ref: { companyId, ref: "FIX-EMP" } },
    update: {},
    create: {
      id: randomUUID(),
      companyId,
      ref: "FIX-EMP",
      name: "Fixture employee",
      nationalId: "2000000000",
      isSaudi: false,
      bankIban: "SA0000000000000000000000",
      hireDate: new Date("2026-01-01"),
      basicSalary: "2000",
      advanceAccountId: asset.id,
    },
  });
  let advance = await db.salaryAdvance.findFirst({ where: { companyId, employeeId: employee.id } });
  if (!advance) {
    const posted = await use("hr_salaryAdvance", {
      employeeId: employee.id,
      grantDate: date,
      amount: "70",
      installmentAmount: "10",
      cashAccountCode: bank.code,
    });
    advance = await db.salaryAdvance.findUniqueOrThrow({ where: { id: posted.id } });
  }
  assert.ok(
    (await use("hr_salaryAdvances", { employee: employee.ref })).some(
      (r) => r.number === advance.number && r.amount === "70.00",
    ),
  );
  assert.equal(
    (await use("journalEntries_search", { id: advance.journalEntryId }))[0].total,
    "70.00",
  );
  const quote = await use("sales_createQuotation", {
    customerId,
    quotationDate: date,
    lines: [
      { description: "Precision fixture", quantity: "3", unitPrice: "0.3833", taxCode: "FIX-TAX" },
    ],
  });
  const detail = await use("quotations_get", { quotation: quote.id });
  const result = (await use("quotations_search", { query: quote.number }))[0];
  for (const q of [quote, detail, result]) {
    assert.equal(q.currency, "SAR");
    assert.equal(q.ledgerGross, "1.1499");
    assert.equal(q.totalGross ?? q.total, "1.15");
  }
  const rendered = await client.callTool({
    name: "quotations_get",
    arguments: { quotation: quote.id, includePdf: true },
  });
  assert.equal(rendered.structuredContent.attachment, "attached");
  const bytes = Buffer.from(
    rendered.content.find((part) => part.type === "resource").resource.blob,
    "base64",
  );
  assert.ok(bytes.subarray(0, 5).equals(Buffer.from("%PDF-")));
  if (process.env.MARKAZ_PDF_PYTHON) {
    const extract = require("node:child_process").spawnSync(
      process.env.MARKAZ_PDF_PYTHON,
      [
        "-c",
        "import sys,io;from pypdf import PdfReader;print(' '.join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages).encode('ascii','ignore').decode())",
      ],
      { input: bytes },
    );
    assert.equal(extract.status, 0, extract.stderr?.toString());
    assert.match(extract.stdout.toString(), /1\.15/);
  }
  return {
    employeeAdvance: advance.number,
    quotation: quote.number,
    quotationPdfBytes: bytes.length,
    quotationPdfAmountExtracted: Boolean(process.env.MARKAZ_PDF_PYTHON),
    purchaseOrder: fresh.number,
    receipt: received.goodsReceipt,
    supplierInvoice: invoice.number,
    supplierNotes: [receivedNote.number, expenseNote.number],
    delivery: delivered.number,
    sale: billed.number,
    asset: fixed.number,
    bookValue: register.netBookValue,
  };
}
module.exports = { operations };
