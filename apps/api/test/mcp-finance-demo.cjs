// Run against a fresh migrated and seeded local markaz_mcp_demo database. See docs/mcp-finance.md.
"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Test } = require("@nestjs/testing");
const { PrismaClient } = require("@erp/db");
const { PrismaAccountingEngine, PrismaNumberingService } = require("@erp/core");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StreamableHTTPClientTransport,
} = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { resolve } = require("node:path");
const serverRoot = process.env.MARKAZ_DEMO_SERVER_DIST || resolve(__dirname, "../dist");
const fromServer = (file) => require(resolve(serverRoot, file));
const { AppModule } = fromServer("app.module.js");
const { RedisService } = fromServer("jobs/redis.service.js");
const { AccessTokenService } = fromServer("ai/mcp/access-tokens.js");
const { PERMISSION_SERVICE } = fromServer("identity/identity.tokens.js");

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(
    ["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname === "/markaz_mcp_demo",
  );
  const fixtureUrl = new URL(process.env.DEMO_FIXTURE_URL ?? url);
  assert.equal(fixtureUrl.host, url.host);
  assert.equal(fixtureUrl.pathname, url.pathname);
  const db = new PrismaClient({ datasourceUrl: fixtureUrl.toString() });
  const actor = await db.user.findUniqueOrThrow({ where: { email: "qa@markaz.example.test" } });
  const companyId = actor.companyId;
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  assert.equal(company.name, "Markaz MCP Demo");
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(fromServer("bots/bots-runtime.host.js").BotsRuntimeHost)
    .useValue({})
    .overrideProvider(RedisService)
    .useValue({})
    .compile();
  const app = mod.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  const tokens = app.get(AccessTokenService);
  const can = (r, a) => app.get(PERMISSION_SERVICE).can(actor.id, a, r, companyId);
  const token = await tokens.create(actor, "MCP finance fixture", "write", can);
  const client = new Client({ name: "finance-regression", version: "1" });
  const transport = new StreamableHTTPClientTransport(
    new URL((await app.getUrl()) + "/v1/ai/mcp"),
    { requestInit: { headers: { authorization: "Bearer " + token.token } } },
  );
  const counts = require("./mcp-coverage.cjs").measureClient(client);
  const auditReferences = new Map();
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.structuredContent?.auditReference && r.structuredContent?.untrusted_data?.id)
      auditReferences.set(
        r.structuredContent.untrusted_data.id,
        r.structuredContent.auditReference,
      );
    if (r.isError) return { error: { ...r.structuredContent?.error, message: r.content[0]?.text } };
    const text = JSON.parse(r.content[0].text);
    const data = text.result ? JSON.parse(text.result) : text;
    return data.untrusted_data ? JSON.parse(data.untrusted_data) : data;
  };
  try {
    await client.connect(transport);
    const catalog = (await client.listTools()).tools;
    assert.ok(catalog.some((t) => t.name === "accounting_reverseJournalEntry"));
    const parties = {};
    for (const [key, kind, name] of [
      ["supplier", "SUPPLIER", "Fixture supplier"],
      ["zero", "SUPPLIER", "Fixture zero"],
      ["both", "CUSTOMER_SUPPLIER", "Fixture both"],
      ["one", "CUSTOMER", "Shared name"],
      ["two", "SUPPLIER", "Shared name"],
    ]) {
      parties[key] = await db.party.upsert({
        where: { companyId_ref: { companyId, ref: "TEST-" + key } },
        create: { id: randomUUID(), companyId, ref: "TEST-" + key, kind, name },
        update: {},
      });
    }
    const accounts = await db.account.findMany({
      where: { companyId, isPostable: true },
      orderBy: { code: "asc" },
      take: 2,
    });
    const now = new Date();
    const period = await db.fiscalPeriod.findFirstOrThrow({
      where: {
        companyId,
        startDate: { lte: now },
        endDate: { gte: new Date(now.toISOString().slice(0, 10)) },
      },
    });
    const engine = new PrismaAccountingEngine(db, new PrismaNumberingService(db));
    const fixtureJournal = await engine.postEntry({
      companyId,
      fiscalPeriodId: period.id,
      entryDate: now,
      postingDate: now,
      currency: "SAR",
      sourceModule: "fixture",
      sourceDocumentType: "fixture",
      sourceDocumentId: "fixture",
      idempotencyKey: "fixture",
      actorId: actor.id,
      correlationId: "demo-seed",
      lines: [
        { accountId: accounts[0].id, debit: "1" },
        { accountId: accounts[1].id, credit: "1" },
      ],
    });
    const common = {
      companyId,
      currency: "SAR",
      actorId: actor.id,
      correlationId: "demo-seed",
      journalEntryId: fixtureJournal.journalEntryId,
    };
    if (!(await db.salesInvoice.count({ where: { companyId } }))) {
      const timestamps = [
        "2026-11-24T21:00:00Z",
        "2026-11-25T20:59:59.999Z",
        "2026-11-25T21:00:00Z",
        "2024-02-29T20:59:59.999Z",
        "2026-10-31T20:59:59.999Z",
      ];
      for (let i = 0; i < 21; i++) {
        const amount = i === 0 ? "40000" : i === 1 ? "31300" : "1";
        await db.salesInvoice.create({
          data: {
            ...common,
            id: randomUUID(),
            customerId: parties.one.id,
            documentType: "INVOICE",
            number: "FIX-" + String(i + 1).padStart(2, "0"),
            invoiceDate: new Date(timestamps[i] ?? "2026-10-10T12:00:00Z"),
            createdAt: i === 20 ? now : new Date(Date.UTC(2026, 10, 1 + i)),
            totalNet: amount,
            totalTax: "0",
            totalGross: amount,
          },
        });
      }
      const date = new Date("2026-11-25");
      const invoiceId = randomUUID();
      for (const [documentType, amount] of [
        ["INVOICE", "20"],
        ["DEBIT_NOTE", "4.65"],
      ]) {
        await db.supplierInvoice.create({
          data: {
            ...common,
            id: documentType === "INVOICE" ? invoiceId : randomUUID(),
            supplierId: parties.supplier.id,
            documentType,
            number: "FIX-" + documentType,
            invoiceDate: date,
            totalNet: amount,
            totalTax: "0",
            totalGross: amount,
            ...(documentType === "DEBIT_NOTE" ? { originalInvoiceId: invoiceId } : {}),
          },
        });
      }
    }
    if (!(await db.payment.count({ where: { companyId, number: "FIX-PAY" } }))) {
      await db.payment.create({
        data: {
          ...common,
          counterAccountId: accounts[1].id,
          id: randomUUID(),
          number: "FIX-PAY",
          direction: "PAYMENT",
          counterpartyKind: "SUPPLIER",
          partyId: parties.supplier.id,
          paymentDate: new Date("2026-11-25"),
          cashAccountId: accounts[0].id,
          method: "CASH",
          amount: "5",
        },
      });
    }
    if (!process.argv.includes("--baseline")) {
      const tax = await db.taxCode.upsert({
        where: { companyId_code: { companyId, code: "FIX-TAX" } },
        create: {
          id: randomUUID(),
          companyId,
          code: "FIX-TAX",
          name: "Fixture tax",
          rate: "0",
          treatment: "OUT_OF_SCOPE",
        },
        update: {},
      });
      const fixtureInvoices = await db.salesInvoice.findMany({
        where: { companyId, number: { startsWith: "FIX-" } },
        include: { lines: true },
      });
      for (const inv of fixtureInvoices.filter((i) => i.lines.length === 0)) {
        const net = inv.number === "FIX-17" ? "0.75" : inv.totalNet.toString();
        await db.salesInvoiceLine.create({
          data: {
            id: randomUUID(),
            salesInvoiceId: inv.id,
            lineNumber: 1,
            description: "Fixture line",
            quantity: "1",
            unitPrice: net,
            netAmount: net,
            taxRate: "0",
            taxAmount: "0",
            taxCodeId: tax.id,
          },
        });
      }
    }
    const day = "2026-11-25";
    if (process.argv.includes("--baseline-operations")) {
      if (catalog.length !== 69 || !process.env.MARKAZ_DEMO_SERVER_DIST)
        throw Error("Select the archived server for this baseline");
      console.log(
        JSON.stringify(
          await require("./mcp-original-workflows.cjs").originalWorkflows({
            call,
            db,
            companyId,
            parties,
            date: day,
            catalog,
          }),
        ),
      );
      return;
    }
    if (process.argv.includes("--intent")) {
      await require("./mcp-intent-probe.cjs").probe({ client, catalog, db, companyId, parties });
      return;
    }
    if (process.argv.includes("--benchmark-only")) {
      await require("./mcp-model-benchmark.cjs").benchmark({
        client,
        catalog,
        db,
        companyId,
        parties,
        date: day,
      });
      return;
    }
    const statement = (party, extra = {}) =>
      call("parties_statement", { party, from: day, to: day, ...extra });
    const invoices = (args) => call("salesInvoices_search", { query: "FIX-", ...args });
    const sales = await invoices({ from: day, to: day });
    const supplier = await statement(parties.supplier.name);
    const manual = await call("accounting_journalEntry", {
      entryDate: now.toISOString().slice(0, 10),
      description: "MCP demo reversal",
      lines: [
        { accountCode: accounts[0].code, debit: "1" },
        { accountCode: accounts[1].code, credit: "1" },
      ],
    });
    assert.ok(manual.number, JSON.stringify(manual));
    const journals = await call("journalEntries_search", { number: manual.number, limit: 25 });
    if (process.argv.includes("--baseline")) {
      console.log(
        JSON.stringify({
          catalog: catalog.length,
          sameDay: sales.matches,
          sum: sales.sumGross,
          supplierSide: supplier.side,
          balance: supplier.closingBalance,
          explicit: (await statement(parties.supplier.name, { side: "SUPPLIER" })).closingBalance,
          manual,
          journalIds: journals.map((j) => j.id ?? null),
        }),
      );
      return;
    }
    assert.equal(sales.matches, 2);
    assert.equal(sales.sumGross, "71300.00");
    for (const key of ["name", "ref", "id"])
      assert.equal((await statement(parties.supplier[key])).closingBalance, "10.35");
    assert.equal((await statement(parties.zero.id)).closingBalance, "0.00");
    assert.equal((await statement(parties.zero.id)).found, true);
    assert.equal((await statement("missing")).found, false);
    assert.equal((await statement("Shared name")).matches.length, 2);
    assert.deepEqual((await statement(parties.both.id)).choices, ["CUSTOMER", "SUPPLIER"]);
    assert.equal((await invoices({ from: "2024-02-29", to: "2024-02-29" })).matches, 1);
    assert.equal((await invoices({ from: "2026-10-31", to: "2026-10-31" })).matches, 1);
    assert.equal((await invoices({ from: day })).matches, 3);
    assert.equal((await invoices({ to: day })).matches, 20);
    for (const [args, code, field] of [
      [{ from: "2026-02-30" }, "INVALID_DATE", "from"],
      [{ to: "2023-02-29" }, "INVALID_DATE", "to"],
      [{ from: "2026-11-26", to: day }, "REVERSED_RANGE", "to"],
    ]) {
      const failure = await invoices(args);
      assert.equal(failure.error.code, code);
      assert.equal(failure.error.field, field);
    }
    let next;
    const ids = [];
    do {
      const page = await invoices({
        sortBy: "createdAt",
        limit: 6,
        ...(next ? { cursor: next } : {}),
      });
      ids.push(...page.newest.map((r) => r.id));
      next = page.nextCursor;
    } while (next && ids.length <= 21);
    assert.equal(ids.length, 21);
    assert.equal(new Set(ids).size, 21);
    const latest = await invoices({ sortBy: "createdAt", limit: 1 });
    assert.equal(latest.newest[0].number, "FIX-21");
    assert.equal((await invoices({ customerId: parties.two.id })).matches, 0);
    const details = await call("salesInvoices_get", { number: "FIX-21", includePdf: false });
    assert.equal(details.id, ids[0]);
    // Match the selected number in a second independent source series even on a repeat run.
    let other = fixtureJournal;
    for (let n = 2; other.number !== manual.number && n <= Number(manual.number); n++) {
      other = await engine.postEntry({
        companyId,
        fiscalPeriodId: period.id,
        entryDate: now,
        postingDate: now,
        currency: "SAR",
        sourceModule: "fixture",
        sourceDocumentType: "fixture",
        sourceDocumentId: "fixture-" + n,
        idempotencyKey: "fixture-" + n,
        actorId: actor.id,
        correlationId: "demo-seed",
        lines: [
          { accountId: accounts[0].id, debit: "1" },
          { accountId: accounts[1].id, credit: "1" },
        ],
      });
    }
    const reverse = (entry) =>
      call("accounting_reverseJournalEntry", { entry, reason: "Duplicate number fixture" });
    const before = await db.journalEntry.count({ where: { companyId } });
    const refusal = await reverse(manual.number);
    assert.match(JSON.stringify(refusal.error), /AMBIGUOUS/);
    assert.equal(await db.journalEntry.count({ where: { companyId } }), before);
    const [first, retry] = await Promise.all([reverse(manual.id), reverse(manual.id)]);
    assert.ok(first.id, JSON.stringify(first));
    assert.equal(first.id, retry.id, JSON.stringify(retry));
    const after = await call("journalEntries_search", { id: manual.id });
    assert.deepEqual(after[0].reversingEntryIds, [first.id]);
    assert.equal(
      await db.journalEntry.count({ where: { reversalOfEntryId: other.journalEntryId } }),
      0,
    );
    const { reconcileInvoices } = require("../scripts/reconcile-mcp-invoices.cjs");
    await require("./mcp-client-adapter.cjs").checkReadAdapter(client);
    const reconciled = await reconcileInvoices(client, { query: "FIX-" });
    assert.equal(reconciled.complete, true, JSON.stringify(reconciled));
    assert.equal(reconciled.checked, 21);
    const independently =
      await db.$queryRaw`SELECT i.number, (i.total_gross-sum(l.net_amount+l.tax_amount))::text AS difference FROM sales_invoices i JOIN sales_invoice_lines l ON l.sales_invoice_id=i.id WHERE i.company_id=${companyId} AND i.number LIKE 'FIX-%' GROUP BY i.id HAVING i.total_gross<>sum(l.net_amount+l.tax_amount)`;
    assert.deepEqual(
      reconciled.discrepancies.map((row) => [row.number, Number(row.difference)]),
      independently.map((row) => [row.number, Number(row.difference)]),
    );
    assert.deepEqual(
      reconciled.discrepancies.map((d) => [d.number, d.difference]),
      [["FIX-17", "0.2500"]],
    );
    const audit = await db.auditLog.findFirstOrThrow({
      where: { companyId, entityId: manual.id, action: "journal_entry.reversed" },
    });
    assert.equal(audit.afterJson.reversingEntryId, first.id);
    for (const [ref, registered] of [
      ["AR-1", "أسامة"],
      ["AR-2", "اسامه"],
    ])
      await db.party.upsert({
        where: { companyId_ref: { companyId, ref } },
        create: {
          id: randomUUID(),
          companyId,
          ref,
          kind: "CUSTOMER",
          name: registered,
          nameAr: registered,
        },
        update: {},
      });
    for (const variant of ["أسامة", "اسامة", "أسامه", "اسامه"]) {
      const search = await call("parties_search", { query: variant });
      const names = search.matches.filter((r) => r.ref.startsWith("AR-"));
      assert.equal(names.length, 2, variant);
      if (["أسامة", "اسامه"].includes(variant)) assert.equal(names[0].name, variant);
    }
    const selection = await call("sales_createOrder", {
      customerId: "اسامه",
      lines: [{ description: "Fixture", quantity: "1", unitPrice: "1", taxCode: "FIX-TAX" }],
    });
    assert.ok(selection.error);
    const comparison = await require("../scripts/reconcile-mcp-supplier.cjs").reconcileSupplier(
      client,
      parties.supplier.ref,
      day,
    );
    assert.equal(comparison.complete, true, JSON.stringify(comparison));
    assert.equal(comparison.computed, "10.3500");
    assert.equal(comparison.difference, "0.0000");
    const p = await call("posting_preview", {
      tool: "accounting_reverseJournalEntry",
      arguments: { entry: manual.id, reason: "Preview demo" },
    });
    assert.equal(p.company.id, companyId);
    assert.ok(p.period);
    const trace = await call("audit_toolTrace", auditReferences.get(manual.id));
    assert.ok(
      trace.journals.some((j) => j.id === manual.id && j.reversedBy.some((r) => r.id === first.id)),
    );
    const secondCompany = await db.company.upsert({
      where: { id: "mcp-demo-other" },
      create: { id: "mcp-demo-other", name: "MCP second demo" },
      update: {},
    });
    const role = await db.role.upsert({
      where: { companyId_name: { companyId: secondCompany.id, name: "MCP statement reader" } },
      create: {
        id: randomUUID(),
        companyId: secondCompany.id,
        name: "MCP statement reader",
        ref: "READ",
      },
      update: {},
    });
    for (const code of ["ai_assistant:use", "party_statement:read", "stock_issue:create"]) {
      const permission = await db.permission.findUniqueOrThrow({ where: { code } });
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        create: { roleId: role.id, permissionId: permission.id },
        update: {},
      });
    }
    const readerActor = await db.user.upsert({
      where: { email: "reader@other.example.test" },
      create: {
        id: randomUUID(),
        ref: "READ",
        companyId: secondCompany.id,
        email: "reader@other.example.test",
        passwordHash: "unused",
        roles: { create: { roleId: role.id } },
      },
      update: {},
    });
    const limited = await tokens.create(readerActor, "Read regression", "read", (r, a) =>
      app.get(PERMISSION_SERVICE).can(readerActor.id, a, r, readerActor.companyId),
    );
    const reader = new Client({ name: "restricted-reader", version: "1" });
    try {
      await reader.connect(
        new StreamableHTTPClientTransport(new URL((await app.getUrl()) + "/v1/ai/mcp"), {
          requestInit: { headers: { authorization: "Bearer " + limited.token } },
        }),
      );
      assert.deepEqual((await reader.listTools()).tools.map((t) => t.name).sort(), [
        "costCenters_list",
        "dashboard_overview",
        "parties_statement",
      ]);
      const centers = await reader.callTool({ name: "costCenters_list", arguments: {} });
      assert.deepEqual(centers.structuredContent.untrusted_data, []);
      const foreign = await reader.callTool({
        name: "parties_statement",
        arguments: { party: parties.supplier.id },
      });
      assert.equal(foreign.structuredContent.untrusted_data.found, false);
    } finally {
      await reader.close();
      await tokens.revoke(readerActor, limited.id);
    }
    const operational = process.argv.includes("--operations")
      ? await require("./mcp-operations-demo.cjs").operations({
          db,
          companyId,
          call,
          client,
          parties,
          now,
        })
      : undefined;
    if (operational) {
      operational.examples = await require("./mcp-examples-demo.cjs").exerciseExamples({
        app,
        client,
        db,
        companyId,
        accounts,
        parties,
        manual,
        call,
        day,
      });
      await db.approvalPolicy.create({
        data: {
          id: randomUUID(),
          companyId,
          subjectType: "mcp_manual_journal",
          thresholdAmount: "3",
          currency: "SAR",
        },
      });
      try {
        const before = await db.journalEntry.count({ where: { companyId } });
        const proposal = await client.callTool({
          name: "accounting_journalEntry",
          arguments: {
            description: "Policy demo",
            lines: [
              { accountCode: accounts[0].code, debit: "5" },
              { accountCode: accounts[1].code, credit: "5" },
            ],
          },
        });
        assert.equal(proposal.structuredContent.status, "PROPOSED");
        assert.equal(await db.journalEntry.count({ where: { companyId } }), before);
        const ref = proposal.structuredContent.auditReference;
        await app.get(fromServer("ai/ai-chat.service.js").AiChatService).decideOne(actor, {
          conversationId: ref.conversationId,
          key: ref.item,
          decision: "approve",
          locale: "en",
        });
        const approved = await call("audit_toolTrace", ref);
        assert.equal(approved.status, "EXECUTED");
        assert.ok(approved.journals[0].id);
        const queued = await client.callTool({
          name: "accounting_journalEntry",
          arguments: {
            description: "Recheck account after approval",
            lines: [
              { accountCode: accounts[0].code, debit: "6" },
              { accountCode: accounts[1].code, credit: "6" },
            ],
          },
        });
        assert.equal(queued.structuredContent.status, "PROPOSED");
        const change = queued.structuredContent.auditReference;
        const originalActive = (
          await db.account.findUniqueOrThrow({ where: { id: accounts[0].id } })
        ).isActive;
        try {
          await db.account.update({ where: { id: accounts[0].id }, data: { isActive: false } });
          await app.get(fromServer("ai/ai-chat.service.js").AiChatService).decideOne(actor, {
            conversationId: change.conversationId,
            key: change.item,
            decision: "approve",
            locale: "en",
          });
          assert.equal((await call("audit_toolTrace", change)).status, "FAILED");
          assert.equal(await db.journalEntry.count({ where: { companyId } }), before + 1);
        } finally {
          await db.account.update({
            where: { id: accounts[0].id },
            data: { isActive: originalActive },
          });
        }
      } finally {
        await db.approvalPolicy.delete({
          where: { companyId_subjectType: { companyId, subjectType: "mcp_manual_journal" } },
        });
      }
    }
    if (operational && process.argv.includes("--coverage"))
      operational.catalog = await require("./mcp-catalog-demo.cjs").exerciseCatalog({
        db,
        companyId,
        call,
        parties,
        date: day,
      });
    if (operational)
      operational.journalReversal = {
        originalId: manual.id,
        reversingId: first.id,
        displayedNumber: manual.number,
        otherSourceEntryId: other.journalEntryId,
        reversingEntryCount: after[0].reversingEntryIds.length,
      };
    const metrics = process.argv.includes("--coverage")
      ? await require("./mcp-coverage.cjs").coverage({
          client,
          catalog,
          counts,
          parties,
          call,
          now,
          operational,
        })
      : undefined;
    if (process.argv.includes("--benchmark"))
      await require("./mcp-model-benchmark.cjs").benchmark({
        client,
        catalog,
        db,
        companyId,
        parties,
        date: day,
      });
    console.log(
      JSON.stringify({
        operational,
        metrics,
        catalog: catalog.length,
        sales: sales.sumGross,
        supplier: supplier.closingBalance,
        invoices: ids.length,
        original: manual.id,
        reversal: first.id,
      }),
    );
  } finally {
    await client.close();
    await tokens.revoke(actor, token.id);
    await app.close();
    await fromServer("documents/pdf-renderer.js").closePdfRenderer();
    await db.$disconnect();
  }
}
main().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
