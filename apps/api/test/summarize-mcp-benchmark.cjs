"use strict";
const fs = require("node:fs");
const path = require("node:path");
const docs = path.join(__dirname, "../../../docs");
const files = [
  "mcp-provider-benchmark.json",
  "mcp-local-before.json",
  "mcp-local-benchmark.json",
  "mcp-local-extended.json",
];
const groups = new Map();
for (const file of files) {
  if (!fs.existsSync(path.join(docs, file))) continue;
  const trace = JSON.parse(fs.readFileSync(path.join(docs, file), "utf8"));
  for (const row of trace.results) {
    const selected = new Set(row.selected);
    const usedSources =
      row.task !== "supplier" ||
      selected.has("reconcile_supplier") ||
      ["parties_statement", "supplierInvoices_search", "payments_search"].every((name) =>
        selected.has(name),
      );
    const completed = row.correct && usedSources;
    const mode =
      file === "mcp-provider-benchmark.json"
        ? "initial loaded timeout"
        : file === "mcp-local-before.json"
          ? "baseline " + row.mode
          : row.mode;
    const key = [mode, row.run].join(" / ");
    const g = groups.get(key) ?? {
      mode,
      run: row.run,
      attempts: 0,
      completed: 0,
      selectionErrors: 0,
      selectionsScored: 0,
      argumentErrors: 0,
      argumentsScored: 0,
      toolErrors: 0,
      discoveryCalls: 0,
      calls: 0,
      retries: 0,
      turns: 0,
      localDefinitionTokens: 0,
      localResultTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInput: 0,
      reportedUsageRuns: 0,
      reportedCacheRuns: 0,
      attachmentBytes: 0,
      latencyMs: 0,
      providerCost: null,
      tasks: [],
    };
    groups.set(key, g);
    g.attempts++;
    if (completed) g.completed++;
    const first = row.selected?.find((name) => name !== "discover_tools");
    const permitted = {
      known: ["salesInvoices_get", "salesInvoices_search"],
      latest: ["salesInvoices_search", "parties_search"],
      supplier: ["parties_statement", "parties_search", "reconcile_supplier"],
      purchase: ["purchasing_createOrder"],
      invoiceSet: ["salesInvoices_search", "reconcile_invoices"],
      asset: ["assets_capitalize", "fixedAssets_search", "assets_categories"],
    };
    if (first) {
      g.selectionsScored++;
      if (!permitted[row.task].includes(first)) g.selectionErrors++;
    }
    if (row.firstAttemptArgumentsCorrect != null) {
      g.argumentsScored++;
      if (!row.firstAttemptArgumentsCorrect) g.argumentErrors++;
    }
    for (const name of [
      "calls",
      "discoveryCalls",
      "toolErrors",
      "retries",
      "turns",
      "latencyMs",
      "attachmentBytes",
    ])
      g[name] += row[name] ?? 0;
    g.localDefinitionTokens += row.definitionTokens;
    g.localResultTokens += row.resultTokens;
    if (row.inputTokens !== null) {
      g.reportedUsageRuns++;
      g.inputTokens += row.inputTokens;
      g.outputTokens += row.outputTokens;
    }
    if (row.cachedInput !== null) {
      g.reportedCacheRuns++;
      g.cachedInput += row.cachedInput;
    }
    g.tasks.push({
      task: row.task,
      completed,
      answerMatched: row.correct,
      readUnderlyingSources: row.task === "supplier" ? usedSources : undefined,
      providerFailure: row.failure?.kind,
    });
  }
}
const results = [...groups.values()].map((g) => ({
  ...g,
  inputTokens: g.reportedUsageRuns ? g.inputTokens : null,
  outputTokens: g.reportedUsageRuns ? g.outputTokens : null,
  cachedInput: g.reportedCacheRuns ? g.cachedInput : null,
  reportedInputPerCompletedTask:
    g.completed && g.reportedUsageRuns === g.attempts
      ? Math.round(g.inputTokens / g.completed)
      : null,
}));
fs.writeFileSync(
  path.join(docs, "mcp-benchmark-summary.json"),
  JSON.stringify(
    {
      scoring:
        "A supplier reconciliation requires the underlying invoices, notes and payments. Costs include failed attempts. Unknown usage is null.",
      results,
    },
    null,
    2,
  ) + "\n",
);
