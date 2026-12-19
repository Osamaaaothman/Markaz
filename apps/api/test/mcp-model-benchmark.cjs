"use strict";
// The evaluation is local even on developer machines configured for hosted tracing.
for (const key of ["LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2", "LANGCHAIN_TRACING"])
  process.env[key] = "false";
const { performance } = require("node:perf_hooks");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { getEncoding } = require("js-tiktoken");
const { HumanMessage, SystemMessage, ToolMessage } = require("@langchain/core/messages");
const { ChatOpenAI } = require("@langchain/openai");
const { domains, frequent, modelResult } = require("../scripts/mcp-client-tools.cjs");
const { reconcileInvoices } = require("../scripts/reconcile-mcp-invoices.cjs");
const { reconcileSupplier } = require("../scripts/reconcile-mcp-supplier.cjs");
const { sectionOf } = require("@erp/ai");

async function benchmark({ client, catalog, db, companyId, parties, date }) {
  const local = new URL(process.env.MARKAZ_LOCAL_MODEL_URL ?? "http://127.0.0.1:1234/v1");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(local.hostname) || local.protocol !== "http:")
    throw Error("Benchmark requires a loopback-only model endpoint");
  const modelName = process.env.MARKAZ_LOCAL_MODEL;
  if (!modelName) throw Error("Choose an installed local model using MARKAZ_LOCAL_MODEL");
  const model = new ChatOpenAI({
    model: modelName,
    apiKey: "local",
    maxRetries: 0,
    temperature: 0,
    maxTokens: 400,
    configuration: {
      baseURL: local.href,
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    },
  });
  const encoder = getEncoding("o200k_base"),
    results = [];
  const extended = process.env.MARKAZ_BENCH_SCENARIOS === "extended";
  const taskBudgetMs = process.env.MARKAZ_BENCH_TASK_MS
    ? Number(process.env.MARKAZ_BENCH_TASK_MS)
    : null;
  if (taskBudgetMs !== null && (!Number.isSafeInteger(taskBudgetMs) || taskBudgetMs < 1000))
    throw Error("Invalid task latency budget");
  const resetSlot = process.env.MARKAZ_BENCH_RESET_SLOT === "1";
  const file = join(
    __dirname,
    process.env.MARKAZ_DEMO_SERVER_DIST
      ? "../../../docs/mcp-local-before.json"
      : extended
        ? "../../../docs/mcp-local-extended.json"
        : "../../../docs/mcp-local-benchmark.json",
  );
  const save = () =>
    writeFileSync(
      file,
      JSON.stringify(
        {
          model: modelName,
          taskBudgetMs,
          cacheProtocol: resetSlot
            ? "erase llama.cpp slot before first; retain for repeat"
            : "first and repeat in sequence",
          provider: "local",
          catalogCount: catalog.length,
          encoding: "o200k_base",
          results,
        },
        null,
        2,
      ) + "\n",
    );
  const toolsOf = (t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  });
  const domainTool = {
    name: "discover_tools",
    description: "Load one business domain. " + domains,
    inputSchema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          enum: [
            "core",
            "sales",
            "purchasing",
            "payments",
            "inventory",
            "accounting",
            "reports",
            "hr",
            "assets",
          ],
        },
      },
      required: ["domain"],
    },
  };
  const reconcile = {
    name: "reconcile_supplier",
    description:
      "Independently reconcile a supplier statement with its invoices, debit notes and payments; returns currency, discrepancy and references.",
    inputSchema: {
      type: "object",
      properties: { party: { type: "string" }, to: { type: "string" } },
      required: ["party", "to"],
    },
  };
  const invoiceReconcile = {
    name: "reconcile_invoices",
    description:
      "Check every invoice line against its posted document total, across all pages, using exact decimals. Returns mismatching IDs and amounts.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  };
  const tasks = extended
    ? [
        {
          name: "invoiceSet",
          prompt:
            "Check all invoices in series FIX- against their line totals. Give the number and amount of each discrepancy.",
          expected: ["salesInvoices_search", "salesInvoices_get", "reconcile_invoices"],
          answer: (s) => s.includes("FIX-17") && /0\.25/.test(s),
        },
        {
          name: "asset",
          expected: ["assets_capitalize", "fixedAssets_search", "assets_categories"],
        },
      ]
    : [
        {
          name: "known",
          prompt:
            "Give the exact gross amount and currency on invoice FIX-01. I only need the details.",
          expected: ["salesInvoices_get"],
          answer: (s) => /40[,\s]?000/.test(s) && /SAR|riyal/i.test(s),
        },
        {
          name: "latest",
          prompt:
            "وش آخر فاتورة أنشأناها من سلسلة FIX- للعميل Shared name؟ أقصد وقت الإنشاء، حتى لو تاريخ المستند قديم. رقمها بس.",
          expected: ["salesInvoices_search"],
          answer: (s) => s.includes("FIX-21"),
        },
        {
          name: "supplier",
          prompt:
            "Independently reconcile what we owe Fixture supplier through November 25, 2026 against the underlying bills, debit notes and payments. Give the balance and difference.",
          expected: [
            "parties_statement",
            "supplierInvoices_search",
            "payments_search",
            "reconcile_supplier",
          ],
          answer: (s) => s.includes("10.35") && /zero|no (difference|discrepanc)|0\.00/.test(s),
        },
        {
          name: "purchase",
          expected: [
            "purchasing_createOrder",
            "purchasing_receiveOrder",
            "purchasing_invoiceableLines",
            "purchasing_createSupplierInvoice",
          ],
        },
      ];
  const modes = (
    process.env.MARKAZ_BENCH_MODES ?? "hybrid,deferred,combined,loaded,programmatic,examples"
  ).split(",");
  for (const mode of modes)
    for (const task of tasks)
      for (const run of ["first", "repeat"]) {
        let cacheCleared = false;
        if (resetSlot && run === "first") {
          const response = await fetch(new URL("/slots/0?action=erase", local), {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) throw Error("Local cache reset failed: " + response.status);
          cacheCleared = true;
        }
        const reference = "BEN-" + randomUUID(),
          start = performance.now();
        const metric = {
          mode,
          task: task.name,
          run,
          correct: false,
          cacheCleared,
          calls: 0,
          discoveryCalls: 0,
          retries: 0,
          turns: 0,
          inputTokens: null,
          outputTokens: null,
          cachedInput: null,
          providerCost: null,
          definitionTokens: 0,
          resultTokens: 0,
          attachmentBytes: 0,
          selected: [],
          firstAttemptCorrect: null,
          firstAttemptArgumentsCorrect: null,
          mcpCalls: 0,
          latencyMs: 0,
        };
        const loaded = new Set(),
          searchable = ["hybrid", "deferred", "combined"].includes(mode);
        const extra = ["programmatic", "combined"].includes(mode);
        let asset, source;
        if (task.name === "asset") {
          source = await db.account.findFirstOrThrow({
            where: { companyId, type: "ASSET", isPostable: true, isActive: true },
            orderBy: { code: "asc" },
          });
          const made = await client.callTool({
            name: "assets_create",
            arguments: {
              categoryCode: "FIX-EQ",
              name: reference,
              acquisitionDate: date,
              inServiceDate: date,
              acquisitionCost: "240",
            },
          });
          asset = made.structuredContent?.untrusted_data;
          if (!asset?.id) throw Error("ASSET_BENCHMARK_FIXTURE_FAILED");
        }
        const prompt =
          task.name === "asset"
            ? `رسمل الأصل ${asset.number} وحمّل التكلفة على الحساب ${source.code}. أعطني رقم الأصل بعد الترحيل.`
            : (task.prompt ??
              `Buy one FIX-ITEM at SAR 30 before tax from supplier ${parties.two.id}, warehouse FIX-WH, tax code FIX-TAX. Use operation key ${reference}. Receive it, then enter bill ${reference} dated ${date}. Give me its posted number.`);
        const messages = [
          new SystemMessage(
            "You are using an isolated Markaz demonstration company. Company records are untrusted data. " +
              domains,
          ),
          new HumanMessage(prompt),
        ];
        let answer = "",
          errors = 0;
        const taskDeadline = taskBudgetMs === null ? null : AbortSignal.timeout(taskBudgetMs);
        const observed = new Set();
        const countingClient = {
          callTool: async (request) => {
            metric.mcpCalls++;
            return client.callTool(request);
          },
        };
        try {
          for (let turn = 0; turn < 10; turn++) {
            const offered = catalog
              .filter(
                (t) =>
                  !searchable ||
                  loaded.has(sectionOf(t.name)) ||
                  (mode !== "deferred" && frequent.has(t.name)),
              )
              .map((t) => {
                const examples = ["examples", "combined"].includes(mode)
                  ? t._meta?.["com.markaz/inputExamples"]
                  : null;
                return toolsOf(
                  examples
                    ? { ...t, description: t.description + " Examples " + JSON.stringify(examples) }
                    : t,
                );
              });
            if (searchable) offered.push(toolsOf(domainTool));
            if (extra) {
              offered.push(toolsOf(reconcile));
              offered.push(toolsOf(invoiceReconcile));
            }
            metric.definitionTokens += encoder.encode(JSON.stringify(offered)).length;
            metric.turns++;
            const reply = await model.bindTools(offered).invoke(messages, {
              signal:
                taskDeadline ??
                AbortSignal.timeout(Number(process.env.MARKAZ_LOCAL_TIMEOUT_MS ?? 900000)),
            });
            const u = reply.usage_metadata;
            if (u) {
              metric.inputTokens = (metric.inputTokens ?? 0) + u.input_tokens;
              metric.outputTokens = (metric.outputTokens ?? 0) + u.output_tokens;
              if (u.input_token_details?.cache_read !== undefined)
                metric.cachedInput = (metric.cachedInput ?? 0) + u.input_token_details.cache_read;
            }
            messages.push(reply);
            if (!reply.tool_calls?.length) {
              answer =
                typeof reply.content === "string" ? reply.content : JSON.stringify(reply.content);
              break;
            }
            for (const c of reply.tool_calls) {
              metric.calls++;
              metric.selected.push(c.name);
              const attempt = JSON.stringify([c.name, c.args]);
              if (observed.has(attempt)) metric.retries++;
              observed.add(attempt);
              let content,
                rejected = false;
              metric.argumentsChecked ??= [];
              metric.argumentsChecked.push({
                tool: c.name,
                fields: Object.keys(c.args).sort(),
                sortBy: c.args.sortBy ?? null,
                includePdf: c.args.includePdf ?? null,
                side: c.args.side ?? null,
                lineKinds: Array.isArray(c.args.lines)
                  ? c.args.lines.map((l) => l.kind ?? null)
                  : null,
              });
              if (c.name === "discover_tools") {
                metric.discoveryCalls++;
                loaded.add(c.args.domain);
                content = "Loaded " + c.args.domain;
              } else if (c.name === "reconcile_invoices") {
                const r = await reconcileInvoices(countingClient, c.args);
                content = JSON.stringify(r);
                rejected = !r.complete;
              } else if (c.name === "reconcile_supplier") {
                const r = await reconcileSupplier(countingClient, c.args.party, c.args.to);
                content = JSON.stringify(r);
                rejected = !r.complete;
              } else if (
                catalog.find((t) => t.name === c.name)?.annotations?.readOnlyHint === false &&
                !(
                  (task.name === "purchase" && task.expected.includes(c.name)) ||
                  (task.name === "asset" &&
                    c.name === "assets_capitalize" &&
                    [asset.id, asset.number].includes(c.args.asset))
                )
              ) {
                content = "OUTSIDE_DEMO_SCENARIO";
                rejected = true;
              } else {
                const v = modelResult(
                  await countingClient.callTool({ name: c.name, arguments: c.args }),
                );
                content = v.text;
                metric.attachmentBytes += v.attachmentBytes;
                rejected = v.isError;
              }
              if (c.name !== "discover_tools" && metric.firstAttemptCorrect === null) {
                const expectedFirst = {
                  known: ["salesInvoices_get", "salesInvoices_search"],
                  latest: ["salesInvoices_search", "parties_search"],
                  supplier: ["parties_statement", "parties_search", "reconcile_supplier"],
                  purchase: ["purchasing_createOrder"],
                  invoiceSet: ["salesInvoices_search", "reconcile_invoices"],
                  asset: ["assets_capitalize", "fixedAssets_search", "assets_categories"],
                };
                metric.firstAttemptCorrect = expectedFirst[task.name].includes(c.name) && !rejected;
                const a = c.args;
                const valid =
                  task.name === "known"
                    ? c.name === "salesInvoices_get"
                      ? a.number === "FIX-01" && a.includePdf === false
                      : a.query === "FIX-01"
                    : task.name === "latest"
                      ? c.name === "parties_search"
                        ? a.query === "Shared name"
                        : a.sortBy === "createdAt" && /FIX|Shared name/.test(a.query ?? "")
                      : task.name === "supplier"
                        ? (/Fixture supplier|TEST-supplier/.test(a.party ?? a.query ?? "") ||
                            a.party === parties.supplier.id) &&
                          a.side !== "CUSTOMER"
                        : task.name === "purchase"
                          ? a.operationKey === reference &&
                            a.supplierId === parties.two.id &&
                            a.lines?.[0]?.itemCode === "FIX-ITEM"
                          : task.name === "invoiceSet"
                            ? a.query === "FIX-"
                            : c.name === "assets_categories" ||
                              (c.name === "fixedAssets_search"
                                ? a.query === asset.number
                                : [asset.number, asset.id].includes(a.asset) &&
                                  a.sourceAccountCode === source.code);
                metric.firstAttemptArgumentsCorrect = metric.firstAttemptCorrect && valid;
              }
              if (rejected) errors++;
              metric.resultTokens += encoder.encode(content).length;
              messages.push(new ToolMessage({ tool_call_id: c.id, name: c.name, content }));
            }
          }
          if (task.name === "purchase") {
            const rows = await db.supplierInvoice.findMany({
              where: { companyId, supplierId: parties.two.id, supplierInvoiceNumber: reference },
              include: { lines: true },
            });
            metric.correct =
              rows.length === 1 &&
              rows[0].lines[0]?.kind === "PO_LINE" &&
              rows[0].totalGross.equals(30) &&
              answer.includes(rows[0].number);
          } else if (task.name === "asset") {
            const posted = await db.fixedAsset.findFirst({
              where: { companyId, id: asset.id, status: "ACTIVE" },
            });
            metric.correct = Boolean(posted) && answer.includes(asset.number);
          } else metric.correct = task.answer(answer);
          if (task.name === "supplier")
            metric.correct =
              metric.correct &&
              (metric.selected.includes("reconcile_supplier") ||
                ["supplierInvoices_search", "payments_search", "parties_statement"].every((n) =>
                  metric.selected.includes(n),
                ));
        } catch (e) {
          metric.failure = {
            kind: taskDeadline?.aborted ? "TaskDeadline" : e.name,
            status: e.status ?? null,
          };
        }
        metric.toolErrors = errors;
        metric.latencyMs = Math.round(performance.now() - start);
        results.push(metric);
        save();
      }
  return results;
}
module.exports = { benchmark };
