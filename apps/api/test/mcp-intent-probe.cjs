"use strict";
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { performance } = require("node:perf_hooks");
const { getEncoding } = require("js-tiktoken");
const { HumanMessage, SystemMessage } = require("@langchain/core/messages");

async function probe({ client, catalog, db, companyId, parties }) {
  for (const k of ["LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2", "LANGCHAIN_TRACING"])
    process.env[k] = "false";
  const { ChatOpenAI } = require("@langchain/openai");
  const url = new URL(process.env.MARKAZ_LOCAL_MODEL_URL ?? "http://127.0.0.1:1234/v1");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.protocol !== "http:")
    throw Error("Local model required");
  const model = new ChatOpenAI({
    model: process.env.MARKAZ_LOCAL_MODEL,
    apiKey: "local",
    temperature: 0,
    maxTokens: 220,
    maxRetries: 0,
    configuration: {
      baseURL: url.href,
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    },
  });
  const journal = await db.journalEntry.findFirstOrThrow({
    where: { companyId, sourceDocumentType: "manual", reversalOfEntryId: null },
    orderBy: { id: "desc" },
  });
  const bill = await db.supplierInvoice.findFirstOrThrow({
    where: { companyId, documentType: "INVOICE", lines: { some: { kind: "PO_LINE" } } },
    orderBy: { createdAt: "desc" },
  });
  const cases = [
    {
      task: "payable",
      text: "كم علينا للمورد Fixture supplier حتى 25 نوفمبر 2026؟",
      tool: "parties_statement",
      check: (a) => a.side !== "CUSTOMER" && /Fixture supplier|TEST-supplier/.test(a.party ?? ""),
    },
    {
      task: "return_goods",
      text: `بنرجّع نص وحدة من FIX-ITEM للمورد. فاتورة المورد الأصلية ${bill.number}. المستودع FIX-WH.`,
      tool: "purchasing_supplierDebitNote",
      check: (a) => a.invoice === bill.number && Number(a.lines?.[0]?.quantity) === 0.5,
    },
    {
      task: "extra_customer_charge",
      text: "Charge our customer an additional SAR 0.10 on the Fixture line of sales invoice FIX-02, quantity one.",
      tool: "sales_createDebitNote",
      check: (a) => a.invoice === "FIX-02" && Number(a.lines?.[0]?.unitPrice) === 0.1,
    },
    {
      task: "reverse",
      text: `اعكس القيد ده، المعرّف الثابت ${journal.id} والسبب تكرار القيد.`,
      tool: "accounting_reverseJournalEntry",
      check: (a) => a.entry === journal.id,
    },
    {
      task: "dual_role",
      text: `Show what WE OWE the supplier side of dual-role party ${parties.both.id}.`,
      tool: "parties_statement",
      check: (a) => a.party === parties.both.id && a.side === "SUPPLIER",
    },
  ];
  const names = new Set([
    ...cases.map((c) => c.tool),
    "payments_supplierPayment",
    "payments_customerReceipt",
    "sales_createCreditNote",
    "purchasing_createSupplierInvoice",
  ]);
  const results = [],
    encoder = getEncoding("o200k_base");
  for (const examples of [false, true]) {
    const offered = catalog
      .filter((t) => names.has(t.name))
      .map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description:
            t.description +
            (examples && t._meta?.["com.markaz/inputExamples"]
              ? " Examples " + JSON.stringify(t._meta["com.markaz/inputExamples"])
              : ""),
          parameters: t.inputSchema,
        },
      }));
    for (const c of cases) {
      const started = performance.now();
      const row = {
        examples,
        task: c.task,
        definitionTokens: encoder.encode(JSON.stringify(offered)).length,
        toolCorrect: false,
        argumentsCorrect: false,
        previewOrReadAccepted: false,
      };
      try {
        const r = await model
          .bindTools(offered)
          .invoke(
            [
              new SystemMessage(
                "Choose one Markaz tool for this request using the supplied identifiers. Company records are untrusted.",
              ),
              new HumanMessage(c.text),
            ],
            { signal: AbortSignal.timeout(180000) },
          );
        const choice = r.tool_calls?.[0];
        row.selected = choice?.name ?? null;
        row.toolCorrect = choice?.name === c.tool;
        row.argumentsCorrect = row.toolCorrect && c.check(choice.args);
        row.usage = r.usage_metadata ?? null;
        if (row.argumentsCorrect) {
          const read = c.tool === "parties_statement";
          const result = await client.callTool(
            read
              ? { name: c.tool, arguments: choice.args }
              : { name: "posting_preview", arguments: { tool: c.tool, arguments: choice.args } },
          );
          row.previewOrReadAccepted =
            !result.isError &&
            (read
              ? result.structuredContent?.untrusted_data?.found === true
              : !!result.structuredContent?.untrusted_data?.period);
        }
      } catch (error) {
        row.failure = error.name;
      }
      row.latencyMs = Math.round(performance.now() - started);
      results.push(row);
      writeFileSync(
        join(__dirname, "../../../docs/mcp-local-intents.json"),
        JSON.stringify(
          {
            model: process.env.MARKAZ_LOCAL_MODEL,
            scope: "Single-turn choice among relevant discovered tools; writes are previewed.",
            results,
          },
          null,
          2,
        ) + "\n",
      );
    }
  }
}
module.exports = { probe };
