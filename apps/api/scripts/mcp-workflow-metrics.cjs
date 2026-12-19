"use strict";
const { channel } = require("node:diagnostics_channel");
const { performance } = require("node:perf_hooks");
const { randomUUID } = require("node:crypto");
const workflowChannel = channel("markaz.mcp.workflow");

// The host can join this event to its own model usage and cost by workflowId.
// Document contents, identifiers, tokens and credentials are excluded from telemetry.
function observeWorkflow(name, run) {
  return async (client, ...args) => {
    const started = performance.now(),
      workflowId = randomUUID();
    let calls = 0,
      rejectedWrites = 0,
      ambiguous = 0,
      replayed = 0,
      attachmentBytes = 0;
    let outcome = "failed",
      lastStep = null;
    const boundedClient = {
      callTool: async (input) => {
        calls++;
        const r = await client.callTool(input);
        const data = r.structuredContent?.untrusted_data,
          code = r.structuredContent?.error?.code ?? data?.code;
        if (code?.startsWith("AMBIGUOUS") || code === "PARTY_SIDE_REQUIRED") ambiguous++;
        if (data?.replayed) replayed++;
        if (
          r.isError &&
          [
            "purchasing_createOrder",
            "purchasing_receiveOrder",
            "purchasing_createSupplierInvoice",
          ].includes(input.name)
        )
          rejectedWrites++;
        for (const v of r.content ?? [])
          if (v.type === "resource" && v.resource.blob)
            attachmentBytes += Buffer.byteLength(v.resource.blob, "base64");
        return r;
      },
    };
    try {
      const r = await run(boundedClient, ...args);
      lastStep = r.state?.lastCompletedStep ?? null;
      outcome = !r.complete
        ? r.error
          ? "failed"
          : "incomplete"
        : r.discrepancies?.length || (r.difference && !/^0(?:\.0+)?$/.test(r.difference))
          ? "discrepancy"
          : "completed";
      // Hosts can attach their billed usage without adding an identifier to model-visible JSON.
      Object.defineProperty(r, "workflowId", { value: workflowId });
      return r;
    } finally {
      workflowChannel.publish({
        workflowId,
        name,
        outcome,
        lastStep,
        calls,
        rejectedWrites,
        ambiguous,
        replayed,
        attachmentBytes,
        elapsedMs: Math.round(performance.now() - started),
      });
    }
  };
}
const usageChannel = channel("markaz.mcp.workflow.usage");
// Use billed cost in a single currency. Some local and hosted clients only report token counts.
function recordWorkflowUsage(workflowId, { inputTokens, cachedInput, outputTokens, cost, currency }) {
  if (!workflowId) throw Error("Workflow ID required");
  if ([inputTokens, cachedInput, outputTokens].some(v => v != null && (!Number.isSafeInteger(v) || v < 0)))
    throw Error("Invalid token usage");
  if (cost != null && (!Number.isFinite(cost) || cost < 0 || !/^[A-Z]{3}$/.test(currency ?? "")))
    throw Error("Invalid billed cost");
  usageChannel.publish({ workflowId, inputTokens: inputTokens ?? null, cachedInput: cachedInput ?? null,
    outputTokens: outputTokens ?? null, cost: cost ?? null, currency: currency ?? null });
}

function workflowCosts(outcomes, usage, currency) {
  const billed = new Map();
  for (const row of usage) {
    if (billed.has(row.workflowId)) throw Error("Pass one final usage record per workflow");
    billed.set(row.workflowId, row);
  }
  const matched = outcomes.map(row => billed.get(row.workflowId));
  const successes = outcomes.filter(row => ["completed", "discrepancy"].includes(row.outcome)).length;
  const covered = matched.filter(row => row?.currency === currency && row.cost != null);
  const total = covered.length === outcomes.length && outcomes.length
    ? covered.reduce((sum, row) => sum + row.cost, 0) : null;
  return { currency, attempts: outcomes.length, successes, pricedAttempts: covered.length, total,
    costPerSuccessfulWorkflow: total !== null && successes ? total / successes : null };
}
module.exports = { observeWorkflow, workflowChannel, recordWorkflowUsage, usageChannel, workflowCosts };
