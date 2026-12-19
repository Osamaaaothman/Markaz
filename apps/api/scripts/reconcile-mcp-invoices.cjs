"use strict";
const { Prisma } = require("@erp/db");

// A client-side read workflow. Pass an authenticated MCP SDK Client, exactly as for an interactive
// call. Only the final summary belongs in the model conversation.
async function reconcileInvoices(client, filters = {}) {
  const discrepancies = [];
  const seen = new Set();
  const cursors = new Set();
  let cursor;
  let completed = 0;
  let stage = "search";
  async function read(name, args) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error("READ_FAILED");
    if (!result.structuredContent || !Object.hasOwn(result.structuredContent, "untrusted_data"))
      throw new Error("UNSUPPORTED_RESPONSE");
    return result.structuredContent.untrusted_data;
  }
  try {
    do {
      stage = "search";
      const page = await read("salesInvoices_search", {
        ...filters,
        limit: 20,
        ...(cursor ? { cursor } : {}),
      });
      for (let start = 0; start < page.newest.length; start += 4) {
        stage = "details";
        const batch = page.newest.slice(start, start + 4);
        const details = await Promise.all(
          batch.map((row) => read("salesInvoices_get", { number: row.number, includePdf: false })),
        );
        for (const [index, doc] of details.entries()) {
          if (doc.id !== batch[index].id || seen.has(doc.id) || !Array.isArray(doc.lines))
            throw new Error("INCONSISTENT_PAGE");
          seen.add(doc.id);
          const expected = doc.lines.reduce(
            (sum, line) => sum.plus(line.ledgerNet).plus(line.ledgerVat),
            new Prisma.Decimal(0),
          );
          const difference = new Prisma.Decimal(doc.ledgerGross).minus(expected);
          if (!difference.isZero())
            discrepancies.push({
              id: doc.id,
              number: doc.number,
              currency: doc.currency,
              recorded: doc.ledgerGross,
              computed: expected.toFixed(4),
              difference: difference.toFixed(4),
            });
          completed++;
        }
      }
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw new Error("REPEATED_CURSOR");
      if (cursor) cursors.add(cursor);
      if (!cursor && completed !== page.matches) throw new Error("MATCH_SET_CHANGED");
    } while (cursor);
    return {
      complete: true,
      checked: completed,
      discrepancyCount: discrepancies.length,
      discrepancies,
    };
  } catch (error) {
    return { complete: false, checked: completed, stage, error: error.message, discrepancies };
  }
}
module.exports = {
  reconcileInvoices: require("./mcp-workflow-metrics.cjs").observeWorkflow(
    "reconcileInvoices",
    reconcileInvoices,
  ),
};
