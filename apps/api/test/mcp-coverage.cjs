"use strict";
const { getEncoding } = require("js-tiktoken");
const { performance } = require("node:perf_hooks");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { frequent, modelResult } = require("../scripts/mcp-client-tools.cjs");

// Redacted observations at the MCP client boundary. Usage and cost stay null for SDK-only runs.
function measureClient(client) {
  const counts = new Map();
  const original = client.callTool.bind(client);
  client.callTool = async function (request, ...rest) {
    const start = performance.now();
    const metrics = counts.get(request.name) ?? {
      calls: 0,
      ok: 0,
      errors: 0,
      attachmentBytes: 0,
      elapsedMs: 0,
    };
    counts.set(request.name, metrics);
    metrics.calls++;
    try {
      const response = await original(request, ...rest);
      const view = modelResult(response);
      metrics.attachmentBytes += view.attachmentBytes;
      metrics[view.isError ? "errors" : "ok"]++;
      return response;
    } catch (e) {
      metrics.errors++;
      throw e;
    } finally {
      metrics.elapsedMs += Math.round(performance.now() - start);
    }
  };
  return counts;
}
async function coverage({ client, catalog, counts, parties, call, now, operational }) {
  const encoder = getEncoding("o200k_base");
  const measure = (value) => encoder.encode(JSON.stringify(value)).length;
  const definitions = catalog.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
  const examples = catalog.map(({ name, description, inputSchema, _meta }) => ({
    name,
    description,
    inputSchema,
    ...(_meta ? { examples: _meta["com.markaz/inputExamples"] } : {}),
  }));
  const required = {
    employees_search: { query: "Fixture" },
    items_search: { query: "FIX-ITEM" },
    accounts_search: { query: "1" },
    parties_statement: { party: parties.supplier.id },
    accounts_statement: { code: "fixture-unknown" },
    salesInvoices_get: { number: "FIX-21", includePdf: false },
    purchasing_invoiceableLines: { supplierId: parties.supplier.id },
    audit_toolTrace: { conversationId: "fixture-unknown", item: "c1" },
    posting_preview: {
      tool: "assets_capitalize",
      arguments: { asset: "fixture-unknown", sourceAccountCode: "fixture" },
    },
  };
  // All writes here were called by explicit scenario tests. Sweep only the reads requiring no scenario.
  for (const t of catalog) {
    if (t.annotations?.readOnlyHint === false || (counts.get(t.name)?.ok ?? 0) > 0) continue;
    try {
      await call(t.name, required[t.name] ?? {});
    } catch {}
  }
  const pdf = await client.callTool({
    name: "salesInvoices_get",
    arguments: { number: "FIX-21", includePdf: true },
  });
  const details = await client.callTool({
    name: "salesInvoices_get",
    arguments: { number: "FIX-21", includePdf: false },
  });
  const attachmentTrace = (r) => {
    const v = modelResult(r);
    return {
      contentTypes: v.contentTypes,
      attachmentBytes: v.attachmentBytes,
      modelVisibleTokens: encoder.encode(v.text).length,
    };
  };
  const replay = async (work) => {
    let calls = 0,
      separateResultTokens = 0,
      transferredBytes = 0;
    const measured = {
      callTool: async (request) => {
        calls++;
        const r = await client.callTool(request),
          view = modelResult(r);
        separateResultTokens += encoder.encode(view.text).length;
        transferredBytes += view.attachmentBytes;
        return r;
      },
    };
    const start = performance.now();
    const r = await work(measured);
    if (!r.complete) throw Error("Incomplete reconciliation: " + JSON.stringify(r));
    return {
      calls,
      separateResultTokens,
      compactResultTokens: measure(r),
      attachmentBytes: transferredBytes,
      elapsedMs: Math.round(performance.now() - start),
      discrepancyCount: r.discrepancies?.length,
      computed: r.computed,
      difference: r.difference,
    };
  };
  const reconciliation = {
    invoices: await replay((c) =>
      require("../scripts/reconcile-mcp-invoices.cjs").reconcileInvoices(c, { query: "FIX-" }),
    ),
    supplier: await replay((c) =>
      require("../scripts/reconcile-mcp-supplier.cjs").reconcileSupplier(
        c,
        parties.supplier.ref,
        "2026-11-25",
      ),
    ),
  };
  const historical = require("./mcp-review-baseline.json");
  const proofs = {
    accounting_journalEntry: "journal search, both source IDs",
    accounting_reverseJournalEntry: "journal search, reversal count, append-only audit",
    purchasing_createOrder: "concurrent replay, conflict, cancellation and receipt",
    sales_createOrder: "concurrent replay, conflict and cancellation",
    purchasing_receiveOrder: "goods receipts, eligible line and receipt count",
    purchasing_createSupplierInvoice: "supplier statement and PO line balance",
    purchasing_supplierDebitNote: "supplier statement, posting and stock checks",
    sales_createDeliveryNote: "warehouse quantities and value",
    sales_createInvoice: "stock quantity, cost and movement ID",
    assets_create: "asset register",
    assets_capitalize: "asset register and monthly charge",
    assets_depreciationRun: "asset register and depreciation journal",
    hr_salaryAdvance: "salary advance register and journal",
    sales_createQuotation: "quotation search, detail and PDF",
    purchasing_approveOrder: "approved order accepted by receiving",
    sales_cancelOrder: "replacement has distinct ID",
    purchasing_cancelOrder: "replacement has distinct ID",
  };
  const rows = catalog.map((t) => ({
    tool: t.name,
    historical: historical.observed[t.name] ?? null,
    independentEvidence:
      proofs[t.name] ??
      (operational?.catalog?.verified.includes(t.name) ? "subsequent MCP document read" : null),
    kind: t.annotations?.readOnlyHint === false ? "write" : "read",
    ...(counts.get(t.name) ?? { calls: 0, ok: 0, errors: 0, elapsedMs: 0, attachmentBytes: 0 }),
  }));
  const report = {
    historical: {
      toolCount: historical.catalogSize,
      rawCatalogTokens: historical.rawCatalogTokens,
      matchedDefinitionTokens: historical.definitionTokens,
    },
    fixture: "isolated local MCP finance demo",
    measuredAt: now.toISOString(),
    records: operational,
    reconciliation,
    definitions: {
      encoding: "o200k_base",
      catalogCount: catalog.length,
      full: measure(definitions),
      fullWithExamples: measure(examples),
      frequentSubset: measure(definitions.filter((t) => frequent.has(t.name))),
      fullyDeferredCustomDefinitions: 0,
    },
    attachmentTrace: { withPdf: attachmentTrace(pdf), detailsOnly: attachmentTrace(details) },
    providerUsage: null,
    providerCost: null,
    tools: rows,
  };
  writeFileSync(
    join(__dirname, "../../../docs/mcp-demo-coverage.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  const uncovered = rows.filter((row) => !row.ok).map((row) => row.tool);
  if (uncovered.length) throw new Error("No accepted MCP result for: " + uncovered.join(", "));
  if (operational?.catalog?.failures.length)
    throw new Error("Catalog scenario failures: " + JSON.stringify(operational.catalog.failures));
  return report.definitions;
}
module.exports = { measureClient, coverage };
