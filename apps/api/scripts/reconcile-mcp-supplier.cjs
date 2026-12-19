"use strict";
const { Prisma } = require("@erp/db");

async function reconcileSupplier(client, party, to) {
  async function read(name, args) {
    const response = await client.callTool({ name, arguments: args });
    if (response.isError || !response.structuredContent) throw new Error(name + " failed");
    return response.structuredContent.untrusted_data;
  }
  async function sumPages(tool, supplierId, currency, delta) {
    let cursor = null,
      count = 0,
      total = new Prisma.Decimal(0);
    const references = [],
      seen = new Set();
    do {
      const page = await read(tool, {
        supplierId,
        to,
        paged: true,
        limit: 25,
        ...(cursor ? { cursor } : {}),
      });
      if (!Array.isArray(page.rows) || !Object.hasOwn(page, "nextCursor"))
        throw new Error(tool + " incomplete page");
      for (const row of page.rows) {
        if (seen.has(row.id) || row.currency !== currency)
          throw new Error(tool + " inconsistent records");
        seen.add(row.id);
        count++;
        total = total.plus(delta(row));
        if (references.length < 6) references.push({ id: row.id, number: row.number });
      }
      if (
        page.nextCursor &&
        (!page.rows.length || page.nextCursor !== page.rows.at(-1).id || page.nextCursor === cursor)
      )
        throw new Error(tool + " invalid cursor");
      cursor = page.nextCursor;
    } while (cursor);
    return { count, total, references };
  }
  try {
    const statement = await read("parties_statement", {
      party,
      side: "SUPPLIER",
      from: "0001-01-01",
      to,
    });
    if (statement.found !== true) return { complete: false, selection: statement };
    const [docs, payments] = await Promise.all([
      sumPages("supplierInvoices_search", statement.partyId, statement.currency, (r) =>
        new Prisma.Decimal(r.ledgerGross).times(r.type === "INVOICE" ? 1 : -1),
      ),
      sumPages("payments_search", statement.partyId, statement.currency, (r) =>
        new Prisma.Decimal(r.ledgerAmount).times(
          (r.direction === "RECEIPT") !== Boolean(r.reversalOf) ? 1 : -1,
        ),
      ),
    ]);
    if (docs.count + payments.count !== statement.lineCount)
      throw new Error("Statement changed during reconciliation");
    const balance = docs.total.plus(payments.total);
    return {
      complete: true,
      supplierId: statement.partyId,
      currency: statement.currency,
      computed: balance.toFixed(4),
      reported: statement.ledgerClosingBalance,
      difference: balance.minus(statement.ledgerClosingBalance).toFixed(4),
      documentCount: docs.count,
      paymentCount: payments.count,
      references: [...docs.references, ...payments.references],
    };
  } catch (e) {
    return { complete: false, error: e.message };
  }
}
module.exports = {
  reconcileSupplier: require("./mcp-workflow-metrics.cjs").observeWorkflow(
    "reconcileSupplier",
    reconcileSupplier,
  ),
};
