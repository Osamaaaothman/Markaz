import { defineWriteTool, ScriptedChatModel, type ScriptedReply } from "@erp/ai";
import { z } from "zod";
import {
  AccountMappingService,
  AgingService,
  ApprovalService,
  BalanceSheetService,
  CashFlowService,
  ChartOfAccountsService,
  GeneralLedgerService,
  IncomeStatementService,
  PartyStatementService,
  PurchaseOrderService,
  QuotationService,
  TrialBalanceService,
  StockLevelService,
  DashboardService,
  EmployeeService,
  ItemService,
  PartyService,
  PrismaAuditLogger,
  AttachmentService,
  LocalFileStorage,
  PrismaAccountingEngine,
  PrismaNumberingService,
  SupplierInvoiceService,
  type IPermissionService,
} from "@erp/core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPurchasingTools } from "./tools/purchasing-tools.js";
import { PrismaClient } from "@erp/db";
import { scopedPrisma } from "../prisma/scoped-transaction.js";
import { newId } from "@erp/shared";
import { AiChatError, AiChatService, type ChatEvent } from "./ai-chat.service.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { buildErpTools } from "./tools/erp-tools.js";
import { buildReportTools } from "./tools/report-tools.js";
import { buildDocumentTools } from "./tools/document-tools.js";
import { buildSalesTools } from "./tools/sales-tools.js";

// The whole assistant path against real PostgreSQL, with a scripted model instead of a provider:
// permissions, proposals, approval, execution through the core services, the freeze trigger,
// and conversation ownership.
// One scripted model per turn; backup models are covered by the graph tests.
process.env["AI_FALLBACK_MODELS"] = "none";

(process.env.DATABASE_URL ? describe : describe.skip)("AI assistant — real PostgreSQL", () => {
  const db = scopedPrisma(new PrismaClient());
  const companyId = newId();
  const owner = { id: newId(), companyId };
  const other = { id: newId(), companyId };
  const audit = new PrismaAuditLogger(db);
  // Per-user grants: "<userId>:<resource>:<action>"; "*" grants everything to the owner.
  const denied = new Set<string>();
  const permissions: IPermissionService = { can: (actorId, action, resource) => Promise.resolve(!denied.has(`${actorId}:${resource}:${action}`)) };
  const tools = buildErpTools({
    prisma: db,
    parties: new PartyService(db, audit),
    employees: new EmployeeService(db, audit),
    items: new ItemService(db, audit),
    accounts: new ChartOfAccountsService(db, audit),
    dashboard: new DashboardService(db, new AgingService(db, new AccountMappingService(db, audit))),
  });
  const settings = new AiSettingsService(db, audit, { AI_PROVIDER: "google", AI_MODEL: "scripted", GEMINI_API_KEY: "unused" });
  let script: ScriptedReply[] = [];
  let lastModel: ScriptedChatModel | null = null;
  // When set, the model answers this many calls from the script, then fails like an overloaded provider.
  let failAfter: number | null = null;
  class FailingModel extends ScriptedChatModel {
    private calls = 0;
    override _generate(...args: Parameters<ScriptedChatModel["_generate"]>): ReturnType<ScriptedChatModel["_generate"]> {
      this.calls += 1;
      if (failAfter !== null && this.calls > failAfter) return Promise.reject(Object.assign(new Error("This model is currently experiencing high demand"), { status: 503 }));
      return super._generate(...args);
    }
  }
  const chat = new AiChatService(db, permissions, audit, settings, tools, () => {
    lastModel = new FailingModel(script);
    return Promise.resolve(lastModel);
  });
  const run = async (fn: (emit: (e: ChatEvent) => void) => Promise<void>): Promise<ChatEvent[]> => {
    const events: ChatEvent[] = [];
    await fn((e) => events.push(e));
    return events;
  };
  const conversationOf = (events: ChatEvent[]): string => (events.find((e) => e.type === "conversation") as { id: string }).id;

  beforeAll(async () => {
    await db.company.create({ data: { id: companyId, name: "AI QA", nameAr: "اختبار المساعد", defaultCurrency: "SAR" } });
    for (const [user, ref] of [[owner, "USR-A1"], [other, "USR-A2"]] as const) {
      await db.user.create({ data: { ...user, ref, email: `${user.id}@example.test`, passwordHash: "unused" } });
    }
  });

  afterAll(async () => {
    await db.aiConversation.deleteMany({ where: { companyId } });
    await db.$disconnect();
  });

  beforeEach(() => { denied.clear(); failAfter = null; });

  it("ask mode never offers a write tool to the model", async () => {
    script = [{ text: "Switch to interactive mode to create things." }];
    await run((emit) => chat.send(owner, { text: "create a customer called X", mode: "ask", locale: "en" }, emit));
    expect(lastModel?.boundToolNames.some((n) => n.startsWith("parties_create"))).toBe(false);
    expect(lastModel?.boundToolNames).toContain("parties_search");
  });

  it("review mode proposes, then creates only what the user approves", async () => {
    script = [
      { toolCalls: [{ name: "parties_createSupplier", args: { name: "QA Supplier Co" } }, { name: "parties_createCustomer", args: { name: "QA Customer Co" } }] },
      { text: "Two changes are ready for review." },
    ];
    const first = await run((emit) => chat.send(owner, { text: "create a supplier and a customer", mode: "review", locale: "en" }, emit));
    const id = conversationOf(first);
    expect(first).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    expect(await db.party.count({ where: { companyId } })).toBe(0);

    script = [{ text: "The supplier was created; the customer was not." }];
    const second = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve", c2: "reject" }, locale: "en" }, emit));
    expect(second.filter((e) => e.type === "outcome").map((e) => (e as { outcome: { status: string } }).outcome.status)).toEqual(["EXECUTED", "REJECTED"]);
    const parties = await db.party.findMany({ where: { companyId }, select: { name: true, kind: true } });
    expect(parties).toEqual([{ name: "QA Supplier Co", kind: "SUPPLIER" }]);
    // The core service wrote the audit row, tagged with the conversation.
    expect(await db.auditLog.count({ where: { action: "party.created", correlationId: `ai:${id}` } })).toBe(1);

    // A second decision on the same proposals is refused (double click, second tab).
    await expect(chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, () => undefined)).rejects.toThrow(AiChatError);
  });

  it("a waiting card survives a new message, can be corrected on the card, and is approved later", async () => {
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA Waiting Co" } }] }, { text: "Ready for review." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "create customer QA Waiting Co", mode: "review", locale: "en" }, emit)));

    // The user writes again before deciding: the card stays open and the model is told it still waits.
    script = [{ text: "The card is still waiting for you." }];
    const second = await run((emit) => chat.send(owner, { conversationId: id, text: "his phone is 0530031266", mode: "review", locale: "en" }, emit));
    expect(second).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    expect((await db.aiChangeItem.findFirst({ where: { conversationId: id, itemKey: "c1" } }))?.status).toBe("PROPOSED");
    const firstSent = lastModel?.seen[0]?.[0]?.content;
    const system = typeof firstSent === "string" ? firstSent : "";
    expect(system).toContain("STILL WAITING");
    expect(system).toContain("c1");
    expect(lastModel?.boundToolNames).toContain("withdraw_proposal");

    // The user corrects the card: every field of the tool is offered, the server re-checks and re-previews.
    const form = await chat.itemForm(owner, id, "c1");
    expect(Object.keys((form.schema as { properties: Record<string, unknown> }).properties)).toEqual(expect.arrayContaining(["name", "phone", "vatNumber"]));
    const revised = await chat.reviseItem(owner, id, "c1", { name: "QA Waiting Co", phone: "0530031266" }, "en");
    expect(revised.preview.fields).toContainEqual({ labelKey: "ai.col.phone", value: "0530031266" });
    await expect(chat.reviseItem(owner, id, "c1", { name: "QA Waiting Co", vatNumber: "123" }, "en")).rejects.toThrow(AiChatError);
    await expect(chat.reviseItem(other, id, "c1", { name: "Hijack" }, "en")).rejects.toThrow(AiChatError);

    script = [{ text: "The customer was created." }];
    await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, emit));
    expect(await db.party.findFirst({ where: { companyId, name: "QA Waiting Co" }, select: { phone: true } })).toEqual({ phone: "0530031266" });
    // A decided card can no longer be edited.
    await expect(chat.reviseItem(owner, id, "c1", { name: "Later" }, "en")).rejects.toThrow(AiChatError);
  });

  it("resumes the user's request after approval and can prepare another decision without a new message", async () => {
    const goal = "Set up both Journey QA records from start to finish: supplier first, then customer.";
    script = [
      { toolCalls: [{ name: "parties_createSupplier", args: { name: "Journey QA Supplier" } }] },
      { text: "Approve the supplier to proceed." },
    ];
    const first = await run((emit) => chat.send(owner, { text: goal, mode: "review", locale: "en" }, emit));
    const id = conversationOf(first);
    script = [
      { toolCalls: [{ name: "parties_createCustomer", args: { name: "Journey QA Customer" } }] },
      { text: "The supplier is saved. The customer is ready for review." },
    ];
    const second = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, emit));
    const approvalHistory = lastModel?.seen[0]?.map((message) => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n");
    expect(approvalHistory).toContain(goal);
    expect(approvalHistory).toContain("continue that request using tools now");
    expect(approvalHistory).toContain("c1: EXECUTED");
    expect(second).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    const items = await db.aiChangeItem.findMany({ where: { conversationId: id }, orderBy: { itemKey: "asc" } });
    expect(items.map(({ itemKey, status }) => [itemKey, status])).toEqual([["c1", "EXECUTED"], ["c2", "PROPOSED"]]);
    expect(await db.party.count({ where: { companyId, name: "Journey QA Customer" } })).toBe(0);

    script = [{ text: "Both records are saved." }];
    const final = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c2: "approve" }, locale: "en" }, emit));
    expect(final).toContainEqual(expect.objectContaining({ type: "done", status: "IDLE" }));
    expect(await db.party.count({ where: { companyId, name: { in: ["Journey QA Supplier", "Journey QA Customer"] } } })).toBe(2);
  });

  it("deciding one message's cards leaves another message's waiting cards open", async () => {
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA First Card" } }] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "first", mode: "review", locale: "en" }, emit)));
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA Second Card" } }] }, { text: "Ready." }];
    await run((emit) => chat.send(owner, { conversationId: id, text: "second", mode: "review", locale: "en" }, emit));

    script = [{ text: "Only the second one was decided." }];
    const decided = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c2: "reject" }, locale: "en" }, emit));
    expect(decided).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    const rows = await db.aiChangeItem.findMany({ where: { conversationId: id }, orderBy: { itemKey: "asc" }, select: { itemKey: true, status: true } });
    expect(rows).toEqual([{ itemKey: "c1", status: "PROPOSED" }, { itemKey: "c2", status: "REJECTED" }]);
  });

  it("rejects a request across messages without calling the model or touching committed and unrelated work", async () => {
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA Other Request" } }] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "separate request", mode: "review", locale: "en" }, emit)));
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "QA Already Approved" } },
      { name: "parties_createCustomer", args: { name: "QA First Pending" } },
    ] }, { text: "Ready." }];
    await run((emit) => chat.send(owner, { conversationId: id, text: "set up these records", mode: "review", locale: "en" }, emit));
    script = [{ toolCalls: [
      { name: "parties_createCustomer", args: { name: "QA Second Pending", nameAr: "$ref:c3.name" } },
      { name: "parties_createCustomer", args: { name: "QA Dependent", nameAr: "$ref:c4.name" } },
      { name: "parties_createCustomer", args: { name: "QA Nested Dependent", nameAr: "$ref:c5.name" } },
    ] }, { text: "Ready." }];
    await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c2: "approve" }, locale: "en" }, emit));

    const before = lastModel;
    const usage = await chat.monthUsage(companyId, owner.id);
    // Include a stale key and submit the remaining keys in reverse order, as a second tab could.
    const input = { conversationId: id, decisions: { c4: "reject", c3: "reject", c2: "reject" }, locale: "en" } as const;
    await expect(chat.decide(other, input, () => undefined)).rejects.toThrow("CONVERSATION_NOT_FOUND");
    const events = await run((emit) => chat.decide(owner, input, emit));
    expect(events.filter((e) => e.type === "outcome").map((e) => e.outcome)).toEqual([
      { key: "c3", status: "REJECTED" }, { key: "c4", status: "REJECTED" },
      { key: "c5", status: "SKIPPED" }, { key: "c6", status: "SKIPPED" },
    ]);
    expect(events).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL", usage: { input: 0, output: 0 } }));
    expect(lastModel).toBe(before);
    expect(await chat.monthUsage(companyId, owner.id)).toEqual(usage);
    const detail = await chat.get(owner, id);
    expect(detail.messages.flatMap((m) => m.changes.map((c) => c.status))).toEqual(["PROPOSED", "EXECUTED", "REJECTED", "REJECTED", "SKIPPED", "SKIPPED"]);
    expect(events).toContainEqual({ type: "token", text: detail.messages.at(-1)?.text });
    expect(await db.party.count({ where: { companyId, name: "QA Already Approved" } })).toBe(1);
    const rejected = await db.aiChangeItem.findMany({ where: { conversationId: id, status: "REJECTED" }, select: { id: true } });
    expect(await db.auditLog.count({ where: { action: "ai_change.rejected", entityId: { in: rejected.map((r) => r.id) } } })).toBe(2);
    await expect(chat.decide(owner, input, () => undefined)).rejects.toThrow("NOTHING_TO_DECIDE");
    expect((await chat.get(owner, id)).conversation.status).toBe("AWAITING_APPROVAL");
  });

  it("uses edited dependencies in the notification dialog and skips only cards still blocked by rejection", async () => {
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "QA Edit Prerequisite" } },
      { name: "parties_createCustomer", args: { name: "QA Edited", nameAr: "$ref:c1.name" } },
      { name: "parties_createCustomer", args: { name: "QA Unedited", nameAr: "$ref:c1.name" } },
    ] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "set up these records", mode: "review", locale: "en" }, emit)));
    const revision = await chat.reviseItem(owner, id, "c2", { name: "QA Edited", nameAr: "مستقل" }, "ar");
    expect(revision.dependsOn).toEqual([]);
    await expect(chat.reviseItem(owner, id, "c2", { name: "QA Edited", nameAr: "$ref:c1.name" }, "en")).rejects.toThrow("INVALID_ARGUMENTS");
    await expect(chat.decideOne(owner, { conversationId: id, key: "c1", decision: "reject", locale: "en" })).resolves.toMatchObject({ status: "REJECTED" });
    const detail = await chat.get(owner, id);
    expect(detail.messages.flatMap((m) => m.changes.map((c) => [c.status, c.dependsOn]))).toEqual([["REJECTED", []], ["PROPOSED", []], ["SKIPPED", ["c1"]]]);
    await expect(chat.decideOne(owner, { conversationId: id, key: "c2", decision: "approve", locale: "en" })).resolves.toMatchObject({ status: "EXECUTED" });
    expect((await chat.get(owner, id)).conversation.status).toBe("IDLE");
  });

  it("emits skipped outcomes for pending descendants when a prerequisite fails its permission check", async () => {
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "QA Failed Prerequisite" } },
      { name: "parties_createCustomer", args: { name: "QA Blocked", nameAr: "$ref:c1.name" } },
      { name: "parties_createCustomer", args: { name: "QA Also Blocked", nameAr: "$ref:c2.name" } },
    ] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "set up these records", mode: "review", locale: "en" }, emit)));
    denied.add(`${owner.id}:party:create`);
    script = [{ text: "Permission denied." }];
    const events = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, emit));
    expect(events.filter((e) => e.type === "outcome").map((e) => e.outcome)).toEqual([
      { key: "c1", status: "FAILED", errorCode: "FORBIDDEN" }, { key: "c2", status: "SKIPPED" }, { key: "c3", status: "SKIPPED" },
    ]);
    expect(events).toContainEqual(expect.objectContaining({ type: "done", status: "IDLE" }));
  });

  it("the model withdraws a waiting card it replaces with a corrected one", async () => {
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA Wrong Name" } }] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "create customer", mode: "review", locale: "en" }, emit)));
    script = [
      { toolCalls: [{ name: "withdraw_proposal", args: { id: "c1" } }, { name: "parties_createCustomer", args: { name: "QA Right Name" } }] },
      { text: "I replaced the card." },
    ];
    const events = await run((emit) => chat.send(owner, { conversationId: id, text: "no, the name is QA Right Name", mode: "review", locale: "en" }, emit));
    expect(events).toContainEqual({ type: "outcome", outcome: { key: "c1", status: "SKIPPED" } });
    const rows = await db.aiChangeItem.findMany({ where: { conversationId: id }, orderBy: { itemKey: "asc" }, select: { itemKey: true, status: true } });
    expect(rows).toEqual([{ itemKey: "c1", status: "SKIPPED" }, { itemKey: "c2", status: "PROPOSED" }]);
  });

  it("lists every supplier when asked without a search word", async () => {
    for (const name of ["QA Supplier A", "QA Supplier B", "QA Both Ways"]) {
      await db.party.create({ data: { id: newId(), companyId, ref: `PRT-L${name.slice(-1)}`, name, kind: name === "QA Both Ways" ? "CUSTOMER_SUPPLIER" : "SUPPLIER" } });
    }
    const search = tools.find((t) => t.name === "parties_search");
    if (!search || search.kind !== "read") throw new Error("parties_search missing");
    const ctx = { actor: { userId: owner.id, companyId }, locale: "en" as const, conversationId: "x", correlationId: "x", can: () => Promise.resolve(true) };
    const result = await search.run(ctx, search.input.parse({ kind: "SUPPLIER" }));
    const names = (result.data as { matches: Array<{ name: string }> }).matches.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(["QA Supplier A", "QA Supplier B", "QA Both Ways"]));
    expect((result.data as { more: boolean }).more).toBe(false);
  });

  it("decided changes are frozen by the database", async () => {
    const executed = await db.aiChangeItem.findFirstOrThrow({ where: { companyId, status: "EXECUTED" } });
    await expect(db.aiChangeItem.update({ where: { id: executed.id }, data: { status: "PROPOSED" } })).rejects.toThrow();
  });

  it("another user cannot read or act on someone else's conversation", async () => {
    const mine = await db.aiConversation.findFirstOrThrow({ where: { companyId, userId: owner.id } });
    await expect(chat.get(other, mine.id)).rejects.toThrow(AiChatError);
    await expect(chat.send(other, { conversationId: mine.id, text: "hi", mode: "ask", locale: "en" }, () => undefined)).rejects.toThrow(AiChatError);
    expect((await chat.list(other)).length).toBe(0);
  });

  it("a user without interact permission cannot use review mode", async () => {
    denied.add(`${owner.id}:ai_assistant:interact`);
    await expect(chat.send(owner, { text: "create", mode: "review", locale: "en" }, () => undefined)).rejects.toThrow(AiChatError);
  });

  it("auto mode is refused while the company switch is off", async () => {
    await expect(chat.send(owner, { text: "create", mode: "auto", locale: "en" }, () => undefined)).rejects.toThrow("AUTO_MODE_OFF");
  });

  it("reopens an automatic chat change with the same preview shape as the live card", async () => {
    const autoSettings = new AiSettingsService(db, audit);
    autoSettings.resolve = async (id) => ({ ...await settings.resolve(id), autoModeEnabled: true });
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "QA Automatic Customer" } }] }, { text: "Done." }];
    const automatic = new AiChatService(db, permissions, audit, autoSettings, tools, () => Promise.resolve(new ScriptedChatModel(script)));
    const id = conversationOf(await run((emit) => automatic.send(owner, { text: "add customer", mode: "auto", locale: "en" }, emit)));
    const saved = (await automatic.get(owner, id)).messages.flatMap((m) => m.changes);
    expect(saved[0]).toMatchObject({ auto: true, status: "EXECUTED", preview: { titleKey: "ai.tool.parties_createCustomer", entity: "", fields: [] } });
  });

  it("a write the user may not do is never proposed", async () => {
    denied.add(`${owner.id}:party:create`);
    script = [{ toolCalls: [{ name: "parties_createCustomer", args: { name: "Blocked" } }] }, { text: "I cannot do that." }];
    const events = await run((emit) => chat.send(owner, { text: "create customer Blocked", mode: "review", locale: "en" }, emit));
    expect(events.some((e) => e.type === "proposed")).toBe(false);
    expect(lastModel?.boundToolNames).not.toContain("parties_createCustomer");
  });

  it("every report tool runs against the real schema for an empty company", async () => {
    const aging = new AgingService(db, new AccountMappingService(db, audit));
    const reports = buildReportTools({
      prisma: db,
      stock: new StockLevelService(db),
      incomeStatement: new IncomeStatementService(db),
      balanceSheet: new BalanceSheetService(db),
      cashFlow: new CashFlowService(db),
      aging,
      partyStatements: new PartyStatementService(db),
      ledger: new GeneralLedgerService(db),
      purchaseOrders: new PurchaseOrderService(db, new ApprovalService(), audit),
    });
    // Every document list too, with filters set so each optional branch reaches the real schema.
    reports.push(...buildDocumentTools({ prisma: db, trialBalance: new TrialBalanceService(db) }));
    const ctx = { actor: { userId: owner.id, companyId }, locale: "ar" as const, conversationId: "t", correlationId: "ai:t", can: () => Promise.resolve(true) };
    const args: Record<string, unknown> = { quotations_get: {quotation:"missing"}, audit_toolTrace: { conversationId: "unknown", item: "c1" }, parties_statement: { party: "QA Supplier Co", side: "SUPPLIER" }, accounts_statement: { code: "NOPE" }, salesInvoices_get: { number: "INV-NOPE" }, journalEntries_search: { from: "2026-01-01", to: "2026-12-31", number: "JE", accountCode: "1" }, reports_trialBalance: { from: "2026-01-01", to: "2026-12-31" }, quotations_search: { query: "x", status: "OPEN", from: "2026-01-01" }, payments_search: { direction: "RECEIPT", query: "x" }, fixedAssets_search: { query: "x" }, hr_salaryAdvances: { employee: "x" } };
    for (const tool of reports) {
      if (tool.kind !== "read") continue;
      const input = tool.input.parse(args[tool.name] ?? {});
      const result = await tool.run(ctx, input);
      expect(result.data).toBeDefined();
    }
  });

  it("prepares a quotation with server-computed totals, then creates it through the core service", async () => {
    const [taxList, createQuotation] = buildSalesTools({ prisma: db, quotations: new QuotationService(db, audit) });
    if (taxList?.kind !== "read" || createQuotation?.kind !== "write") throw new Error("unexpected tool kinds");
    await db.taxCode.create({ data: { id: newId(), companyId, code: "VAT15", name: "Standard 15%", rate: "15", treatment: "STANDARD" } });
    const customer = await new PartyService(db, audit).create({ name: "Chair Buyer", kind: "CUSTOMER" }, owner, "ai:q");
    const ctx = { actor: { userId: owner.id, companyId }, locale: "en" as const, conversationId: "q", correlationId: "ai:q", can: () => Promise.resolve(true) };
    const input = createQuotation.input.parse({ customerId: customer.id, quotationDate: "2026-11-22", lines: [{ description: "Chairs", quantity: "2", unitPrice: "100" }] });

    const preview = await createQuotation.preview(ctx, input);
    const value = (key: string): string | undefined => preview.fields.find((f) => f.labelKey === key)?.value;
    expect(preview.warningKeys).toBeUndefined();
    expect([value("ai.col.net"), value("ai.col.tax"), value("ai.col.total")]).toEqual(["200.00", "30.00", "230.00"]);

    const done = await createQuotation.execute(ctx, input);
    const saved = await db.quotation.findFirstOrThrow({ where: { companyId, id: (done.data as { id: string }).id } });
    expect(saved.totalGross.toFixed(2)).toBe("230.00");
    expect(saved.status).toBe("OPEN");
  });

  it("reads an attached invoice, posts it after approval with server totals, and keeps the file with it", async () => {
    const files = new AttachmentService(db, audit, permissions, new LocalFileStorage(mkdtempSync(join(tmpdir(), "ai-files-"))));
    const withFiles = new AiChatService(db, permissions, audit, settings, tools, () => {
      lastModel = new ScriptedChatModel(script);
      return Promise.resolve(lastModel);
    }, undefined, files);
    // A tiny valid PNG: the store checks the bytes, not the name.
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
    script = [{ text: "I read it." }];
    const events = await run((emit) => withFiles.send(owner, { text: "enter this invoice", mode: "review", locale: "en", file: { name: "فاتورة.png", bytes: png } }, emit));
    const id = conversationOf(events);

    // The model received the picture's bytes; the database keeps only the reference.
    const sent = JSON.stringify(lastModel?.seen[0]?.at(-1)?.content);
    expect(sent).toContain(Buffer.from(png).toString("base64"));
    const row = await db.aiMessage.findFirstOrThrow({ where: { conversationId: id, role: "human" } });
    expect(JSON.stringify(row.payload)).not.toContain(Buffer.from(png).toString("base64"));
    expect(row.uiBlocks).toEqual([{ kind: "upload", name: "فاتورة.png", contentType: "image/png", sizeBytes: png.length }]);
    const fileId = /Attached file (f[0-9a-z]+)/.exec(sent)?.[1];
    expect(fileId).toBeDefined();

    // Books the invoice can post to.
    const year = new Date().getUTCFullYear();
    const fy = await db.fiscalYear.create({ data: { id: newId(), companyId, name: `FY${year}-ai`, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) } });
    await db.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fy.id, periodNumber: 1, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) } });
    const account = async (code: string, type: string, normalBalance: string): Promise<string> =>
      (await db.account.create({ data: { id: newId(), ref: `AI-${code}-${companyId.slice(0, 6)}`, companyId, code, name: code, type, normalBalance, isPostable: true } })).id;
    const mappings = new AccountMappingService(db, audit);
    await mappings.set("ACCOUNTS_PAYABLE", await account("2100", "LIABILITY", "CREDIT"), owner, "t");
    await mappings.set("VAT_INPUT", await account("1300", "ASSET", "DEBIT"), owner, "t");
    await account("5200", "EXPENSE", "DEBIT");
    if (!(await db.taxCode.findFirst({ where: { companyId, code: "VAT15" } }))) {
      await db.taxCode.create({ data: { id: newId(), companyId, code: "VAT15", name: "Standard 15%", rate: "15", treatment: "STANDARD" } });
    }
    const supplier = await new PartyService(db, audit).create({ name: "Office Rent Co", kind: "SUPPLIER" }, owner, "t");

    const invoices = new SupplierInvoiceService(db, new PrismaAccountingEngine(db, new PrismaNumberingService()), mappings, audit);
    const [, createInvoice] = buildPurchasingTools({ prisma: db, invoices, attachments: files });
    if (createInvoice?.kind !== "write") throw new Error("unexpected tool kind");
    expect(createInvoice.risk).toBe("high");
    const ctx = { actor: { userId: owner.id, companyId }, locale: "en" as const, conversationId: id, correlationId: `ai:${id}`, can: () => Promise.resolve(true) };
    const args = {
      supplierId: supplier.id, supplierInvoiceNumber: "R-77", invoiceDate: `${year}-03-01`, sourceFileId: fileId,
      lines: [{ kind: "EXPENSE", accountCode: "5200", description: "March rent", quantity: "1", unitPrice: "1000" }],
    };

    // A misread total on the document is flagged; the card shows the server's figures.
    const misread = await createInvoice.preview(ctx, createInvoice.input.parse({ ...args, documentTotals: { gross: "1100.00" } }));
    expect(misread.warningKeys).toContain("ai.warn.totalsMismatch");
    // 30 x 83.3333 is the printed 2500.00 once rounded to the printed cents: no false mismatch.
    const split = await createInvoice.preview(ctx, createInvoice.input.parse({
      ...args, lines: [{ ...args.lines[0], quantity: "30", unitPrice: "83.3333" }], documentTotals: { net: "2500.00", tax: "375.00", gross: "2875.00" },
    }));
    expect(split.warningKeys).toBeUndefined();
    const input = createInvoice.input.parse({ ...args, documentTotals: { net: "1000", tax: "150", gross: "1150.00" } });
    const preview = await createInvoice.preview(ctx, input);
    expect(preview.warningKeys).toBeUndefined();
    expect(preview.fields.find((f) => f.labelKey === "ai.col.total")?.value).toBe("1150.00");

    const done = await createInvoice.execute(ctx, input);
    const invoiceId = (done.data as { id: string; fileAttached: boolean }).id;
    expect((done.data as { fileAttached: boolean }).fileAttached).toBe(true);
    const saved = await db.supplierInvoice.findFirstOrThrow({ where: { companyId, id: invoiceId } });
    expect(saved.totalGross.toFixed(2)).toBe("1150.00");
    const attached = await db.attachment.findMany({ where: { companyId, ownerType: "SUPPLIER_INVOICE", ownerId: invoiceId } });
    expect(attached.map((a) => a.originalName)).toEqual(["فاتورة.png"]);

    // A file id from another conversation is not found.
    expect((await createInvoice.preview({ ...ctx, conversationId: "other" }, input)).warningKeys).toContain("ai.warn.fileNotFound");
  });

  it("a turn belongs to the server: it is not running once saved, and only its owner can stop it", async () => {
    script = [{ text: "done" }];
    const events = await run((emit) => chat.send(owner, { text: "hello", mode: "ask", locale: "en" }, emit));
    const id = conversationOf(events);
    expect(chat.isRunning(id)).toBe(false);
    expect((await chat.get(owner, id)).conversation.running).toBe(false);
    await expect(chat.stop(owner, id)).resolves.toEqual({ stopped: false });
    await expect(chat.stop(other, id)).rejects.toThrow(AiChatError);
  });

  it("compacts a long conversation into a summary the model then receives as memory", async () => {
    // Small limits so three turns are enough. Each model creation takes the next script from the queue.
    const queue: ScriptedReply[][] = [];
    let last: ScriptedChatModel | null = null;
    const compacting = new AiChatService(db, permissions, audit, settings, tools, () => {
      last = new ScriptedChatModel(queue.shift() ?? [{ text: "ok" }]);
      return Promise.resolve(last);
    }, { maxTokens: 300, keepRecentTokens: 100 });
    const long = "تفاصيل ".repeat(200);
    queue.push([{ text: `first answer ${long}` }]);
    const first = await run((emit) => compacting.send(owner, { text: `first question ${long}`, mode: "ask", locale: "ar" }, emit));
    const id = conversationOf(first);
    queue.push([{ text: `second answer ${long}` }]);
    await run((emit) => compacting.send(owner, { conversationId: id, text: `second question ${long}`, mode: "ask", locale: "ar" }, emit));
    // Third turn: the history is over the limit, so the first exchange is folded into a summary.
    queue.push([{ text: "- Created supplier PRT-000123 for the user" }], [{ text: "third answer" }]);
    const third = await run((emit) => compacting.send(owner, { conversationId: id, text: "third question", mode: "ask", locale: "ar" }, emit));
    expect(third).toContainEqual(expect.objectContaining({ type: "compacted", compactions: 1 }));
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id } });
    expect(conv.summary).toContain("PRT-000123");
    expect(conv.summaryThroughSeq).toBeGreaterThan(0);
    // The answering model got the summary in its system prompt and no longer got the first question.
    const sent = (last as ScriptedChatModel | null)?.seen[0] ?? [];
    expect(JSON.stringify(sent[0]?.content ?? "")).toContain("PRT-000123");
    expect(JSON.stringify(sent.slice(1).map((m) => m.content))).not.toContain("first question");
    // The user still sees every message, plus a divider where the compaction happened.
    const detail = await compacting.get(owner, id);
    expect(detail.messages.some((m) => m.role === "divider")).toBe(true);
    expect(detail.messages.filter((m) => m.role === "user")).toHaveLength(3);
  });

  it("keeps the cards shown before the model failed, so they can still be approved", async () => {
    script = [{ toolCalls: [{ name: "parties_createSupplier", args: { name: "QA Partial Supplier" } }] }];
    failAfter = 1;
    const first = await run((emit) => chat.send(owner, { text: "create a supplier", mode: "review", locale: "en" }, emit));
    const id = conversationOf(first);
    expect(first).toContainEqual(expect.objectContaining({ type: "error", code: "PROVIDER_BUSY" }));
    expect(first).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    expect(await db.aiChangeItem.count({ where: { conversationId: id, status: "PROPOSED" } })).toBe(1);

    failAfter = null;
    script = [{ text: "The supplier was created." }];
    const second = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, emit));
    const outcome = second.find((e) => e.type === "outcome") as { outcome: { key: string; status: string } } | undefined;
    expect(outcome?.outcome).toMatchObject({ key: "c1", status: "EXECUTED" });
    expect(await db.party.count({ where: { companyId, name: "QA Partial Supplier" } })).toBe(1);
  });

  it("refreshes previews only when every parent has executed and leaves invalid references editable", async () => {
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "QA Preview Supplier" } },
      { name: "parties_createSupplier", args: { name: "QA Preview Supplier Two" } },
      { name: "parties_createCustomer", args: { name: "QA Invalid Link", nameAr: "$ref:c1.missing" } },
      { name: "parties_createCustomer", args: { name: "QA Two Links", nameAr: "$ref:c1.name", phone: "$ref:c2.name" } },
      { name: "parties_createCustomer", args: { name: "QA Invalid Email", email: "$ref:c1.name" } },
    ] }, { text: "Ready." }];
    const id = conversationOf(await run((emit) => chat.send(owner, { text: "set up the records", mode: "review", locale: "en" }, emit)));
    script = [{ text: "First saved." }];
    const events = await run((emit) => chat.decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, emit));
    expect(events).toContainEqual(expect.objectContaining({ type: "done", status: "AWAITING_APPROVAL" }));
    expect(events.filter((e) => e.type === "preview_updated").map((e) => [e.key, e.preview.warningKeys])).toEqual([
      ["c3", ["ai.error.INVALID_ARGUMENTS"]], ["c5", ["ai.error.INVALID_ARGUMENTS"]],
    ]);
    await expect(chat.reviseItem(owner, id, "c3", { name: "QA Invalid Link", nameAr: "مستقل" }, "en")).resolves.toMatchObject({ dependsOn: [] });
    await chat.decideOne(owner, { conversationId: id, key: "c2", decision: "approve", locale: "en" });
    const saved = (await chat.get(owner, id)).messages.flatMap((m) => m.changes);
    expect(saved.find((c) => c.key === "c4")?.preview.fields.map((f) => f.value)).toEqual(["QA Two Links", "QA Preview Supplier", "QA Preview Supplier Two"]);
    expect(saved.find((c) => c.key === "c5")).toMatchObject({ status: "PROPOSED", preview: { warningKeys: ["ai.error.INVALID_ARGUMENTS"] } });
  });

  it("an MCP review token turns a write into a waiting card the user approves in the app", async () => {
    const token = { id: newId(), name: "Claude Desktop", scope: "review" as const };
    await db.aiAccessToken.create({ data: { id: token.id, companyId, userId: owner.id, name: token.name, scope: "review", tokenHash: newId(), tokenPrefix: "mkz_mcp_test" } });
    const r = await chat.externalWrite(owner, token, "parties_createSupplier", { name: "MCP Supplier" });
    expect(r.status).toBe("PROPOSED");
    await expect(chat.externalActionStatus(owner, token.id, r.id)).resolves.toMatchObject({ status: "PROPOSED", result: null });
    await expect(chat.externalActionStatus(other, token.id, r.id)).rejects.toThrow("CHANGE_NOT_FOUND");
    expect(await db.party.count({ where: { companyId, name: "MCP Supplier" } })).toBe(0);
    const conv = await db.aiConversation.findUniqueOrThrow({ where: { id: r.conversationId } });
    expect(conv.title).toBe("MCP · Claude Desktop");
    expect(conv.status).toBe("AWAITING_APPROVAL");
    // The next write lands in the same conversation with the next card number.
    const r2 = await chat.externalWrite(owner, token, "parties_createCustomer", { name: "MCP Customer", nameAr: "$ref:c1.name" });
    expect([r2.conversationId, r2.id]).toEqual([r.conversationId, "c2"]);
    await expect(chat.decideOne(owner, { conversationId: r.conversationId, key: r2.id, decision: "approve", locale: "en" })).rejects.toThrow("DEPENDENCY_PENDING");
    await expect(run((emit) => chat.decide(owner, { conversationId: r.conversationId, decisions: { [r2.id]: "approve" }, locale: "en" }, emit))).rejects.toThrow("DEPENDENCY_PENDING");
    await expect(chat.externalActionStatus(owner, token.id, r2.id)).resolves.toMatchObject({ status: "PROPOSED", dependsOn: [r.id] });
    // The notification bell sees both, newest first; another user sees none of them.
    const activity = await chat.mcpActivity(owner);
    expect(activity.slice(0, 2).map((x) => [x.key, x.status, x.tokenName])).toEqual([["c2", "PROPOSED", "Claude Desktop"], ["c1", "PROPOSED", "Claude Desktop"]]);
    expect(await chat.mcpActivity(other)).toEqual([]);

    script = [{ text: "Done." }];
    const decided = await run((emit) => chat.decide(owner, { conversationId: r.conversationId, decisions: { [r.id]: "approve" }, locale: "en" }, emit));
    expect(decided.some((e) => e.type === "outcome")).toBe(true);
    const update = decided.find((e) => e.type === "preview_updated");
    expect(update?.key).toBe(r2.id);
    expect(update?.preview.fields).toContainEqual({ labelKey: "ai.col.nameAr", value: "MCP Supplier" });
    const reloaded = (await chat.get(owner, r.conversationId)).messages.flatMap((m) => m.changes).find((c) => c.key === r2.id);
    expect(reloaded?.preview).toEqual(update?.preview);
    const edited = await chat.reviseItem(owner, r.conversationId, r2.id, { name: "MCP Customer", nameAr: "$ref:c1.name", phone: "123" }, "en");
    expect(edited).toMatchObject({ args: { nameAr: "$ref:c1.name" }, dependsOn: [r.id] });
    expect((await chat.itemForm(owner, r.conversationId, r2.id)).args).toMatchObject({ nameAr: "$ref:c1.name" });
    expect(await db.party.count({ where: { companyId, name: "MCP Supplier" } })).toBe(1);
    await expect(chat.externalWrite(owner, token, "parties_createSupplier", { name: "" })).rejects.toThrow(AiChatError);

    // The notification dialog decides one card on its own, with no model reply; a second click is refused.
    const one = await chat.decideOne(owner, { conversationId: r.conversationId, key: r2.id, decision: "approve", locale: "en" });
    expect(one.status).toBe("EXECUTED");
    const confirmed = await chat.externalActionStatus(owner, token.id, r2.id);
    expect(confirmed.status).toBe("EXECUTED");
    expect(typeof confirmed.result?.["id"]).toBe("string");
    expect(await db.party.count({ where: { companyId, name: "MCP Customer" } })).toBe(1);
    await expect(chat.decideOne(owner, { conversationId: r.conversationId, key: r2.id, decision: "approve", locale: "en" })).rejects.toThrow("NOTHING_TO_DECIDE");
    expect(await db.party.count({ where: { companyId, name: "MCP Customer" } })).toBe(1);
    const third = await chat.externalWrite(owner, token, "parties_createSupplier", { name: "MCP Rejected" });
    expect((await chat.decideOne(owner, { conversationId: r.conversationId, key: third.id, decision: "reject", locale: "en" })).status).toBe("REJECTED");
    await expect(chat.externalActionStatus(owner, token.id, third.id)).resolves.toMatchObject({ status: "REJECTED", result: null });
    expect(await db.party.count({ where: { companyId, name: "MCP Rejected" } })).toBe(0);
  });

  it("preserves earlier commits, rolls back an interrupted middle write and resumes the same remaining cards", async () => {
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "Recovery One" } },
      { name: "parties_createCustomer", args: { name: "Recovery Two" } },
      { name: "parties_createSupplier", args: { name: "Recovery Three", nameAr: "$ref:c2.name" } },
    ] }, { text: "Review the cards." }];
    const conversationId = conversationOf(await run((emit) => chat.send(owner, { text: "create three records", mode: "review", locale: "en" }, emit)));
    const interruptedTools = tools.map((tool) => tool.kind !== "write" || tool.name !== "parties_createCustomer" ? tool : {
      ...tool,
      execute: async (...args: Parameters<typeof tool.execute>) => {
        // The domain operation and its audit both succeeded. Simulate a post-write interruption.
        await tool.execute(...args);
        throw new Error("lost the response");
      },
    });
    const interrupted = new AiChatService(db, permissions, audit, settings, interruptedTools);
    const input = { conversationId, decisions: { c1: "approve", c2: "approve", c3: "approve" }, locale: "en" } as const;
    const events: ChatEvent[] = [];
    const edits = { c2: { phone: "123" }, c3: { phone: "456" } };
    await expect(interrupted.decide(owner, { ...input, edits }, (e) => events.push(e))).rejects.toThrow("REVIEW_INTERRUPTED");
    expect(events.filter((e) => e.type === "outcome").map((e) => e.outcome.key)).toEqual(["c1"]);
    expect(await db.aiConversation.findUniqueOrThrow({ where: { id: conversationId } })).toMatchObject({
      resumable: true, turnOwner: null, status: "AWAITING_APPROVAL",
    });
    const saved = await db.aiChangeItem.findMany({ where: { conversationId }, orderBy: { itemKey: "asc" } });
    expect(saved.map((row) => row.status)).toEqual(["EXECUTED", "PROPOSED", "PROPOSED"]);
    expect(saved[1]).toMatchObject({ args: { name: "Recovery Two", phone: "123" }, editedFields: ["phone"] });
    expect(saved[2]).toMatchObject({ args: { name: "Recovery Three", phone: "456" }, editedFields: ["phone"] });
    expect(await db.auditLog.count({ where: { action: "party.created", correlationId: `ai:${conversationId}` } })).toBe(1);
    expect(await db.party.count({ where: { companyId, name: { startsWith: "Recovery " } } })).toBe(1);
    script = [{ text: "All three saved." }];
    await chat.decide(owner, input, () => undefined);
    const parties = await db.party.findMany({ where: { companyId, name: { startsWith: "Recovery " } }, orderBy: { name: "asc" } });
    expect(parties.map((p) => p.name)).toEqual(["Recovery One", "Recovery Three", "Recovery Two"]);
    expect(parties[1]?.nameAr).toBe("Recovery Two");
    expect(parties[1]?.phone).toBe("456");
    expect(parties[2]?.phone).toBe("123");
    expect(await db.auditLog.count({ where: { action: "party.created", correlationId: `ai:${conversationId}` } })).toBe(3);
    expect(JSON.stringify(lastModel?.seen[0]?.map((m) => m.content))).toContain("c1: EXECUTED");
  });

  it("rolls back a successful domain operation if PostgreSQL rejects its receipt", async () => {
    script = [{ toolCalls: [{ name: "parties_createSupplier", args: { name: "Receipt failure" } }] }, { text: "Review this." }];
    const conversationId = conversationOf(await run((emit) => chat.send(owner, { text: "create supplier", mode: "review", locale: "en" }, emit)));
    const malformedResult = tools.map((tool) => tool.kind !== "write" || tool.name !== "parties_createSupplier" ? tool : {
      ...tool,
      execute: async (...args: Parameters<typeof tool.execute>) => {
        const result = await tool.execute(...args);
        // PostgreSQL jsonb refuses U+0000. The service and its audit already returned.
        return { ...result, data: { ...result.data, invalid: "\u0000" } };
      },
    });
    const service = new AiChatService(db, permissions, audit, settings, malformedResult);
    const request = { conversationId, key: "c1", decision: "approve", locale: "en" } as const;
    await expect(service.decideOne(owner, request)).rejects.toThrow("REVIEW_INTERRUPTED");
    expect(await db.party.count({ where: { companyId, name: "Receipt failure" } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "party.created", correlationId: `ai:${conversationId}` } })).toBe(0);
    expect(await db.aiChangeItem.findFirst({ where: { conversationId } })).toMatchObject({ status: "PROPOSED", result: null });
    await expect(chat.decideOne(owner, request)).resolves.toMatchObject({ status: "EXECUTED" });
    expect(await db.party.count({ where: { companyId, name: "Receipt failure" } })).toBe(1);
  });

  it.each(["approve", "reject", "refresh", "forbidden"] as const)("rolls back failed inserts, retains dependent drafts and follows a replacement parent on %s", async (next) => {
    script = [{ toolCalls: [
      { name: "parties_createSupplier", args: { name: "Rolled back" } },
      { name: "parties_createCustomer", args: { name: "Wait for corrected supplier", nameAr: "$ref:c1.name" } },
      { name: "parties_createSupplier", args: { name: "Final " + next, nameAr: "$ref:c2.name" } },
    ] }, { text: "Review the cards." }];
    const conversationId = conversationOf(await run((emit) => chat.send(owner, { text: "prepare two records", mode: "review", locale: "en" }, emit)));
    const domainFailure = tools.map((tool) => tool.kind !== "write" || tool.name !== "parties_createSupplier" ? tool : {
      ...tool,
      execute: async (...args: Parameters<typeof tool.execute>) => {
        await tool.execute(...args);
        throw Object.assign(new Error("invalid address"), { code: "ADDRESS_INVALID" });
      },
    });
    const service = new AiChatService(db, permissions, audit, settings, domainFailure);
    await expect(service.decideOne(owner, { conversationId, key: "c1", decision: "approve", locale: "en" }))
      .resolves.toMatchObject({ status: "FAILED", errorCode: "ADDRESS_INVALID" });
    expect(await db.party.count({ where: { companyId, name: "Rolled back" } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "party.created", correlationId: `ai:${conversationId}` } })).toBe(0);
    const rows = await db.aiChangeItem.findMany({ where: { conversationId }, orderBy: { itemKey: "asc" } });
    expect(rows.map((row) => row.status)).toEqual(["FAILED", "PROPOSED", "PROPOSED"]);
    await expect(service.decideOne(owner, { conversationId, key: "c2", decision: "approve", locale: "en" })).rejects.toThrow("DEPENDENCY_PENDING");
    const revision = await chat.reviseItem(owner, conversationId, "c1", { name: "Corrected " + next }, "en");
    expect(revision.key).toBe("c4");
    const child = await db.aiChangeItem.findFirstOrThrow({ where: { conversationId, itemKey: "c2" } });
    expect(child).toMatchObject({ dependsOn: ["c4"], args: { nameAr: "$ref:c4.name" } });
    if (next === "forbidden") denied.add(`${owner.id}:party:create`);
    script = [{ text: "Reviewed." }];
    const decisions = next === "approve"
      ? { c2: "approve", c3: "approve", c4: "approve" } as const
      : { c4: next === "reject" ? "reject" : "approve" } as const;
    const events = await run((emit) => chat.decide(owner, { conversationId, decisions, locale: "en" }, emit));
    const outcomes = events.filter((e) => e.type === "outcome").map((e) => [e.outcome.key, e.outcome.status]);
    if (next === "refresh") {
      expect(outcomes).toEqual([["c4", "EXECUTED"]]);
      expect(events.find((e) => e.type === "preview_updated")).toMatchObject({ key: "c2", revision: child.revision + 1 });
      const saved = await db.aiChangeItem.findFirstOrThrow({ where: { conversationId, itemKey: "c2" } });
      expect(JSON.stringify(saved.preview)).toContain("Corrected refresh");
    } else if (next === "approve") {
      expect(outcomes).toEqual([["c4", "EXECUTED"], ["c2", "EXECUTED"], ["c3", "EXECUTED"]]);
      expect(await db.party.count({ where: { companyId, nameAr: "Corrected approve" } })).toBe(1);
    } else {
      expect(outcomes).toEqual([["c4", next === "reject" ? "REJECTED" : "FAILED"], ["c2", "SKIPPED"], ["c3", "SKIPPED"]]);
      expect(await db.party.count({ where: { companyId, name: "Final " + next } })).toBe(0);
    }
  });

  it("serializes replicas, refuses stale approvals and keeps a receipt when the client disconnects after commit", async () => {
    script = [{ toolCalls: [{ name: "parties_createSupplier", args: { name: "Before edit" } }] }, { text: "Review this." }];
    const conversationId = conversationOf(await run((emit) => chat.send(owner, { text: "add a supplier", mode: "review", locale: "en" }, emit)));
    await chat.reviseItem(owner, conversationId, "c1", { name: "After edit" }, "en");
    const replica = new AiChatService(db, permissions, audit, settings, tools);
    const request = { conversationId, decisions: { c1: "approve" }, locale: "en" } as const;
    await expect(replica.decide(owner, { ...request, versions: { c1: 0 } }, () => undefined)).rejects.toThrow("CHANGE_STALE");
    const disconnected = (event: ChatEvent) => { if (event.type === "outcome") throw new Error("disconnected"); };
    const attempts = await Promise.allSettled([chat.decide(owner, request, disconnected), replica.decide(owner, request, disconnected)]);
    const errors = attempts.map((attempt) => attempt.status === "rejected" ? (attempt.reason as Error).message : "");
    expect(errors).toContain("disconnected");
    expect(errors.some((e) => e === "TURN_RUNNING" || e === "NOTHING_TO_DECIDE")).toBe(true);
    expect(await db.party.count({ where: { companyId, name: "Before edit" } })).toBe(0);
    expect(await db.party.count({ where: { companyId, name: "After edit" } })).toBe(1);
    expect(await db.aiChangeItem.findFirst({ where: { conversationId } })).toMatchObject({ status: "EXECUTED", args: { name: "After edit" } });
    expect(await db.aiConversation.findUniqueOrThrow({ where: { id: conversationId } })).toMatchObject({ resumable: true, status: "IDLE" });
    await expect(replica.decide(owner, request, disconnected)).rejects.toThrow("NOTHING_TO_DECIDE");
  });

  it("does not consume approval if sales values or blockers change after preview", async () => {
    const token = { id: newId(), name: "Fresh preview", scope: "review" as const };
    await db.aiAccessToken.create({ data: { ...token, companyId, userId: owner.id, tokenHash: newId(), tokenPrefix: "mkz_mcp_test" } });
    let total = "49";
    let warningKeys: string[] = [];
    const execute = jest.fn(() => Promise.resolve({ data: { total } }));
    const quotation = defineWriteTool({
      name: "sales_createQuotation", description: "Test dynamic preview", risk: "low",
      input: z.object({}), permission: { resource: "quotation", action: "create" },
      preview: () => Promise.resolve({ entity: "quotation", titleKey: "ai.preview.createQuotation",
        fields: [{ labelKey: "ai.col.total", value: total }], warningKeys }),
      execute,
    });
    const service = new AiChatService(db, permissions, audit, settings, [quotation]);
    const proposal = await service.externalWrite(owner, token, quotation.name, {});
    const approve = () => service.decideOne(owner, { conversationId: proposal.conversationId, key: proposal.id, decision: "approve", locale: "en" });
    total = "50";
    await expect(approve()).rejects.toThrow("CHANGE_STALE");
    expect(await db.aiChangeItem.findFirst({ where: { conversationId: proposal.conversationId } }))
      .toMatchObject({ revision: 1, status: "PROPOSED", preview: { fields: [{ value: "50" }] } });
    warningKeys = ["ai.error.INSUFFICIENT_STOCK"];
    await expect(approve()).rejects.toThrow("CHANGE_STALE");
    expect(execute).not.toHaveBeenCalled();
    warningKeys = [];
    await expect(approve()).resolves.toMatchObject({ status: "EXECUTED" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ executionKey: `ai:${proposal.conversationId}:${proposal.id}` }), {});
  });

  it("replays MCP writes with the original receipt and rejects mismatched retries even when archived", async () => {
    const token = { id: newId(), name: "Retrying client", scope: "write" as const };
    await db.aiAccessToken.create({ data: { ...token, companyId, userId: owner.id, tokenHash: newId(), tokenPrefix: "mkz_mcp_test" } });
    const key = newId();
    const first = await chat.externalWrite(owner, token, "parties_createSupplier", { name: "Retry test", phone: "123" }, key);
    await chat.update(owner, first.conversationId, { archived: true });
    await expect(chat.externalWrite(owner, token, "parties_createSupplier", { phone: "123", name: "Retry test" }, key)).resolves.toEqual(first);
    await expect(chat.externalWrite(owner, token, "parties_createSupplier", { name: "Different" }, key)).rejects.toThrow("CHANGE_STALE");
    expect(await db.aiChangeItem.count({ where: { conversationId: first.conversationId } })).toBe(1);
    expect(await db.party.count({ where: { companyId, name: "Retry test" } })).toBe(1);
  });

  it("an MCP write token cannot execute sensitive tools before an in-app decision", async () => {
    const token = { id: newId(), name: "High risk", scope: "write" as const };
    await db.aiAccessToken.create({ data: { ...token, companyId, userId: owner.id, tokenHash: newId(), tokenPrefix: "mkz_mcp_test" } });
    const execute = jest.fn(() => Promise.resolve({ data: { ok: true } }));
    const high = defineWriteTool({
      name: "payments_test", description: "Test sensitive operation", risk: "high", input: z.object({}),
      permission: { resource: "payment", action: "create" },
      preview: () => Promise.resolve({ titleKey: "test", entity: "payment", fields: [] }), execute,
    });
    const service = new AiChatService(db, permissions, audit, settings, [high]);
    const proposal = await service.externalWrite(owner, token, high.name, {}, "retry");
    expect(proposal.status).toBe("PROPOSED");
    expect(await service.externalWrite(owner, token, high.name, {}, "retry")).toEqual(proposal);
    expect(execute).not.toHaveBeenCalled();
    await service.decideOne(owner, { conversationId: proposal.conversationId, key: proposal.id, decision: "approve", locale: "en" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("an MCP write token can run low-risk changes only with the user's auto permission", async () => {
    const token = { id: newId(), name: "Claude Code", scope: "write" as const };
    await db.aiAccessToken.create({ data: { id: token.id, companyId, userId: owner.id, name: token.name, scope: "write", tokenHash: newId(), tokenPrefix: "mkz_mcp_test" } });
    // No company auto-mode switch needed: the client asks its own user before the call.
    const done = await chat.externalWrite(owner, token, "parties_createSupplier", { name: "MCP Direct" });
    expect(done.status).toBe("EXECUTED");
    expect(await db.party.count({ where: { companyId, name: "MCP Direct" } })).toBe(1);
    // A later call resolves "$ref" against the executed result.
    const ref = await chat.externalWrite(owner, token, "parties_createCustomer", { name: "MCP Direct Customer", nameAr: "$ref:c1.name" });
    expect(ref.status).toBe("EXECUTED");
    const linked = (await chat.get(owner, ref.conversationId)).messages.flatMap((m) => m.changes).find((c) => c.key === ref.id);
    expect(linked).toMatchObject({ dependsOn: [done.id], args: { nameAr: "$ref:c1.name" } });
    expect(linked?.preview.fields).toContainEqual({ labelKey: "ai.col.nameAr", value: "MCP Direct" });
    expect(await db.party.count({ where: { companyId, name: "MCP Direct Customer", nameAr: "MCP Direct" } })).toBe(1);
    // Without the user's own auto permission the token cannot write at all.
    denied.add(`${owner.id}:ai_assistant:auto`);
    await expect(chat.externalWrite(owner, token, "parties_createSupplier", { name: "No auto perm" })).rejects.toThrow("FORBIDDEN");
    expect(await db.party.count({ where: { companyId, name: "No auto perm" } })).toBe(0);
    denied.delete(`${owner.id}:ai_assistant:auto`);
  });
});
