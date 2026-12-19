"use strict";
const assert = require("node:assert/strict");
const { anthropicReadTask } = require("../scripts/mcp-client-tools.cjs");

// Replay a native Messages pause locally. The MCP calls, PDF and permission discovery are real.
async function checkReadAdapter(client) {
  const { workflowCosts } = require("../scripts/mcp-workflow-metrics.cjs");
  const outcomes = [{workflowId:"one", outcome:"discrepancy"}, {workflowId:"two", outcome:"failed"}];
  const usage = [{workflowId:"one", currency:"USD", cost:0.04}, {workflowId:"two", currency:"USD", cost:0.08}];
  assert.equal(workflowCosts(outcomes, usage, "USD").costPerSuccessfulWorkflow, 0.12);
  assert.equal(workflowCosts(outcomes, usage.slice(1), "USD").costPerSuccessfulWorkflow, null);
  const requests = [],
    attachments = [];
  const messagesApi = {
    async create(request) {
      requests.push(request);
      if (requests.length === 1) {
        const definition = request.tools.find((t) => t.name === "salesInvoices_get");
        assert.ok(definition.allowed_callers.includes("code_execution_20260120"));
        assert.equal(definition.defer_loading, true);
        assert.ok(!request.tools.some((t) => t.name === "accounting_reverseJournalEntry"));
        return {
          container: { id: "fixture-container" },
          stop_reason: "tool_use",
          usage: {},
          content: [
            {
              type: "tool_use",
              id: "read",
              name: "salesInvoices_get",
              input: { number: "FIX-21", includePdf: true },
              caller: { type: "code_execution_20260120", tool_id: "fixture-execution" },
            },
            { type: "tool_use", id: "write", name: "accounting_reverseJournalEntry", input: {} },
          ],
        };
      }
      assert.equal(request.container, "fixture-container");
      const results = request.messages.at(-1).content;
      assert.equal(results[0].tool_use_id, "read");
      assert.equal(results[0].is_error, false);
      assert.ok(results[0].content.includes("FIX-21"));
      assert.ok(!results[0].content.includes("JVBER"));
      assert.deepEqual(results[1], {
        type: "tool_result",
        tool_use_id: "write",
        content: "READ_TOOL_UNAVAILABLE",
        is_error: true,
      });
      return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: "done" }] };
    },
  };
  const response = await anthropicReadTask({
    messagesApi,
    client,
    model: "local-contract-test",
    prompt: "Read invoice FIX-21",
    options: { loading: "hybrid", programmatic: true },
    onAttachment: (resource) => attachments.push(resource.mimeType),
  });
  assert.equal(response.complete, true);
  assert.equal(requests.length, 2);
  assert.deepEqual(attachments, ["application/pdf"]);
}
module.exports = { checkReadAdapter };
