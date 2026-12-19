"use strict";
const { createHash } = require("node:crypto");

// Supply durable load/save callbacks for one intent. Save before each dependent write.
// Each invocation still goes through the caller's MCP token and the server's approval checks.
async function purchaseThroughMcp(client, intent, { load, save, stopAfter }) {
  if (!intent.order.operationKey) throw Error("An operation key is required");
  const digest = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
  const state = (await load()) ?? { digest, lastCompletedStep: "none" };
  if (state.digest !== digest) throw Error("WORKFLOW_KEY_CONFLICT");
  async function call(name, args) {
    if (state.approval) {
      if (state.approval.tool !== name) throw Error("APPROVAL_STEP_MISMATCH");
      const trace = await client.callTool({
        name: "audit_toolTrace",
        arguments: state.approval.reference,
      });
      const row = trace.structuredContent?.untrusted_data;
      if (!row?.found || row.status !== "EXECUTED" || !row.documentId)
        throw Error(row?.status ?? "APPROVAL_REQUIRED");
      delete state.approval;
      return { id: row.documentId, number: row.number, goodsReceipt: row.number };
    }
    const r = await client.callTool({ name, arguments: args });
    if (r.isError)
      throw Error(r.content?.[0]?.text ?? r.structuredContent?.error?.code ?? "MCP_ERROR");
    if (r.structuredContent?.status === "PROPOSED") {
      state.approval = { tool: name, reference: r.structuredContent.auditReference };
      throw Error("APPROVAL_REQUIRED");
    }
    return r.structuredContent.untrusted_data;
  }
  try {
    if (!state.order) {
      const order = await call("purchasing_createOrder", intent.order);
      state.order = { id: order.id, number: order.number };
      state.lastCompletedStep = "order";
      await save(state);
    }
    if (stopAfter === "order") return { complete: false, state };
    if (!state.receipt) {
      const receipt = await call("purchasing_receiveOrder", {
        ...intent.receipt,
        order: state.order.id,
        operationKey: intent.order.operationKey,
      });
      state.receipt = { id: receipt.id, number: receipt.goodsReceipt };
      state.lastCompletedStep = "receipt";
      await save(state);
    }
    if (stopAfter === "receipt") return { complete: false, state };
    if (!state.billArguments) {
      const lines = await call("purchasing_invoiceableLines", {
        supplierId: intent.order.supplierId,
      });
      const resolved = intent.invoice.lines.map((line) => {
        const matches = lines.filter(
          (l) =>
            l.order === state.order.number &&
            l.itemCode === line.itemCode &&
            (!line.purchaseOrderLineId || l.purchaseOrderLineId === line.purchaseOrderLineId),
        );
        if (matches.length !== 1) throw Error("PURCHASE_ORDER_LINE_SELECTION_REQUIRED");
        const { itemCode, ...args } = line;
        return { ...args, kind: "PO_LINE", purchaseOrderLineId: matches[0].purchaseOrderLineId };
      });
      state.billArguments = {
        ...intent.invoice,
        supplierId: intent.order.supplierId,
        lines: resolved,
      };
      await save(state);
    }
    if (!state.invoice) {
      const bill = await call("purchasing_createSupplierInvoice", state.billArguments);
      state.invoice = { id: bill.id, number: bill.number };
      state.lastCompletedStep = "invoice";
      await save(state);
    }
    return { complete: true, state };
  } catch (error) {
    await save(state);
    return { complete: false, error: String(error.message).slice(0, 400), state };
  }
}
module.exports = {
  purchaseThroughMcp: require("./mcp-workflow-metrics.cjs").observeWorkflow(
    "purchaseThroughMcp",
    purchaseThroughMcp,
  ),
};
