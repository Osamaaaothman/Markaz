"use strict";
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// Use the archived API on a fixture that has already been initialized by the operational test.
async function originalWorkflows({ call, db, companyId, parties, date, catalog }) {
  const suffix = randomUUID();
  const lines = [{ itemCode: "FIX-ITEM", quantity: "1", unitPrice: "40", taxCode: "FIX-TAX" }];
  const report = {
    revision: "fa24ad2f38167b4d0da00d61d7f54d3cc4796f9d",
    catalogCount: catalog.length,
  };
  for (const [label, create, cancel, args] of [
    [
      "purchase",
      "purchasing_createOrder",
      "purchasing_cancelOrder",
      { supplierId: parties.two.id, warehouseCode: "FIX-WH" },
    ],
    ["sale", "sales_createOrder", "sales_cancelOrder", { customerId: parties.one.id }],
  ]) {
    const request = { ...args, lines, notes: suffix, orderDate: date };
    const first = await call(create, request);
    if (!first.number) throw Error("BASELINE_ORDER_SETUP_FAILED " + JSON.stringify(first.error));
    const cancelled = await call(cancel, { order: first.number });
    const retry = await call(create, request);
    report[label] = {
      first: first.number,
      cancelAccepted: !cancelled.error,
      retry: retry.number ?? null,
      reused: retry.number === first.number,
    };
  }
  const quoted = await call("sales_createQuotation", {
    customerId: parties.one.id,
    quotationDate: date,
    notes: suffix,
    lines: [{ description: "Rounding", quantity: "3", unitPrice: "0.3833", taxCode: "FIX-TAX" }],
  });
  const search = await call("quotations_search", { query: quoted.number });
  report.quotation = { created: quoted.totalGross, searched: search[0]?.total };
  const arabic = {};
  for (const query of ["أسامة", "اسامة", "أسامه", "اسامه"]) {
    const r = await call("parties_search", { query });
    arabic[query] = r.matches?.filter((p) => p.ref?.startsWith("AR-")).length ?? null;
  }
  report.arabic = arabic;
  const invoices = await call("salesInvoices_search", {
    query: "FIX-",
    sortBy: "createdAt",
    limit: 1,
  });
  report.invoiceSearch = {
    first: invoices.newest[0]?.number,
    returned: invoices.newest.length,
    matches: invoices.matches,
    cursorAvailable: "nextCursor" in invoices,
  };
  report.assetCategoryDiscovery = catalog.some((t) => t.name === "assets_categories");
  const reference = await db.supplierInvoice.findFirst({
    where: { companyId, documentType: "INVOICE", lines: { some: { kind: "PO_LINE" } } },
    orderBy: { createdAt: "desc" },
  });
  if (reference) {
    const n = await call("purchasing_supplierDebitNote", {
      invoice: reference.id,
      date,
      notes: suffix,
      lines: [{ itemCode: "FIX-ITEM", quantity: "0.01" }],
    });
    report.receiptBackedDebitNote = {
      accepted: !n.error,
      error: n.error?.message?.split(":")[0] ?? null,
    };
  }
  fs.writeFileSync(
    path.join(__dirname, "../../../docs/mcp-original-workflows.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  return report;
}
module.exports = { originalWorkflows };
