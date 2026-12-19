// Nest controllers are ESM. Run with jest.cost-centers.config.cjs and
// --testRegex sales-workflow.esm-test.ts against the isolated test database.
import "reflect-metadata";
import type { ModuleRef } from "@nestjs/core";
import { ScriptedChatModel, type ErpTool, type ScriptedReply, type ToolContext } from "@erp/ai";
import {
  AccountMappingService, GoodsDeliveryNoteService, GoodsReceiptService, ItemService, PartyService,
  PrismaAccountingEngine, PrismaAuditLogger, PrismaNumberingService, QuotationService,
  SalesInvoiceService, SalesOrderService, TaxCodeService, WarehouseService,
} from "@erp/core";
import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { SalesInvoiceIssueGuard } from "../../compliance/sales-invoice-issue.guard.js";
import { scopedPrisma } from "../../prisma/scoped-transaction.js";
import { SalesController } from "../../sales/sales.controller.js";
import { AiChatService, type ChatEvent } from "../ai-chat.service.js";
import { AiSettingsService } from "../ai-settings.service.js";
import { buildActionTools } from "./action-tools.js";
import { buildErpTools, type AiToolServices } from "./erp-tools.js";
import { buildSalesTools } from "./sales-tools.js";

(process.env.DATABASE_URL ? describe : describe.skip)("AI sale, recovery and stock return — PostgreSQL", () => {
  const prisma = scopedPrisma(new PrismaClient());
  const companyId = newId();
  const actor = { id: newId(), companyId };
  const ctx: ToolContext = {
    actor: { companyId, userId: actor.id }, conversationId: newId(), correlationId: newId(),
    can: () => Promise.resolve(true), locale: "ar",
  };
  const audit = new PrismaAuditLogger(prisma);
  const mappings = new AccountMappingService(prisma, audit);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const invoices = new SalesInvoiceService(prisma, engine, mappings, audit, new SalesInvoiceIssueGuard().validate);
  const quotations = new QuotationService(prisma, audit);
  const orders = new SalesOrderService(prisma, audit);
  const parties = new PartyService(prisma, audit);
  const sales = Object.assign(Object.create(SalesController.prototype) as object, {
    invoices, orders, quotations, deliveryNotes: new GoodsDeliveryNoteService(prisma, audit),
  });
  const moduleRef = { get: () => sales } as unknown as ModuleRef;
  const tools: ErpTool[] = [
    ...buildActionTools({ prisma, moduleRef }), ...buildSalesTools({ prisma, quotations }),
    ...buildErpTools({ prisma, parties } as AiToolServices),
  ];
  const settings = new AiSettingsService(prisma, audit, { AI_PROVIDER: "google", AI_MODEL: "scripted", GEMINI_API_KEY: "unused" });
  const chat = (script: ScriptedReply[] = []) => new AiChatService(
    prisma, { can: () => Promise.resolve(true) }, audit, settings, tools,
    () => Promise.resolve(new ScriptedChatModel(script)),
  );
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  let itemId: string;
  let warehouseId: string;
  function draft(name: string, body: unknown) {
    const tool = tools.find((t) => t.name === name);
    if (tool?.kind !== "write") throw new Error(name);
    const args = tool.input.parse(body);
    return {
      preview: () => tool.preview(ctx, args),
      post: () => tool.execute(ctx, args),
    };
  }
  beforeAll(async () => {
    await prisma.company.create({ data: {
      id: companyId, name: "Synthetic sale", defaultCurrency: "SAR", countryCode: "SA",
      vatNumber: "399999999900003", crNumber: "1010010000", crNumberScheme: "CRN",
      streetName: "Street", district: "District", city: "City", buildingNumber: "5001", postalCode: "12211",
    } });
    await prisma.user.create({ data: { ...actor, ref: "USR-AI", email: `${actor.id}@example.test`, passwordHash: "unused" } });
    const year = await prisma.fiscalYear.create({ data: {
      id: newId(), companyId, name: "Test", startDate: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)),
      endDate: new Date(Date.UTC(now.getUTCFullYear(), 11, 31)),
    } });
    await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: year.id, startDate: year.startDate, endDate: year.endDate, periodNumber: 1 } });
    for (const [code, mapping, type, normalBalance] of [
      ["1040", "INVENTORY", "ASSET", "DEBIT"], ["2010", "GRNI", "LIABILITY", "CREDIT"],
      ["1200", "ACCOUNTS_RECEIVABLE", "ASSET", "DEBIT"], ["4100", "SALES_REVENUE", "REVENUE", "CREDIT"],
      ["2300", "VAT_OUTPUT", "LIABILITY", "CREDIT"], ["5100", "COST_OF_GOODS_SOLD", "EXPENSE", "DEBIT"],
    ] as const) {
      const account = await prisma.account.create({ data: { id: newId(), ref: newId(), companyId, code, name: mapping, type, normalBalance } });
      await mappings.set(mapping, account.id, actor, newId());
    }
    await prisma.egsUnit.create({ data: {
      id: newId(), companyId, name: "Sandbox", status: "ACTIVE", environment: "sandbox",
      businessCategory: "Retail", invoiceTypes: "1100", serial: newId(),
    } });
    await new TaxCodeService(prisma, audit).addSaudiDefaults(actor, newId());
    const warehouses = new WarehouseService(prisma, audit);
    warehouseId = (await warehouses.create({ code: "WH1", name: "Main", nameAr: "المستودع الرئيسي" }, actor, newId())).id;
    await warehouses.create({ code: "WH2", name: "Secondary" }, actor, newId());
    itemId = (await new ItemService(prisma, audit).create({ code: "SKU", name: "Synthetic item", unit: "PCS" }, actor, newId())).id;
    await new GoodsReceiptService(prisma, engine, mappings, audit).create({
      warehouseId, documentDate: now, lines: [{ itemId, quantity: "56", unitCost: "48" }],
    }, actor, newId(), newId());
  }, 30_000);
  afterAll(async () => { await prisma.$disconnect(); });

  it("keeps identifiers separate and rejects mismatched formats on both create and update", async () => {
    expect(() => draft("parties_createCustomer", { name: "Test", commercialRegistration: "399999999800003" })).toThrow();
    expect(() => draft("parties_update", { partyId: "id", vatNumber: "0012345678" })).toThrow();
    const created = await draft("parties_createCustomer", { name: "CR only", commercialRegistration: "0012345678" }).post();
    expect(await prisma.party.findUniqueOrThrow({ where: { id: String(created.data.id) } })).toMatchObject({
      commercialRegistration: "0012345678", vatNumber: null,
    });
  });

  it("preflights downstream problems, keeps the saved delivery and posts the linked invoice and partial return exactly once", async () => {
    const customer = await draft("parties_createCustomer", { name: "QA customer", vatNumber: "399999999800003" }).post();
    const customerId = String(customer.data.id);
    const lines = [{ itemCode: "SKU", quantity: "50", unitPrice: "49" }];
    const quote = await draft("sales_createQuotation", { customerId, lines }).post();
    const order = await draft("sales_convertQuotation", { quotation: quote.data.id }).post();
    const delivery = draft("sales_createDeliveryNote", { order: order.data.id });
    const preflight = await delivery.preview();
    expect(preflight.warningKeys).toBeUndefined();
    expect(preflight.invoiceWarningKeys).toEqual(expect.arrayContaining([
      "ai.error.COMPLIANCE_BUYER_ADDRESS_INVALID", "ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED", "ai.error.WAREHOUSE_REQUIRED",
    ]));
    const note = await delivery.post();
    expect((await delivery.preview()).warningKeys).toContain("ai.error.NOTHING_TO_DELIVER");
    const source = { goodsDeliveryNoteId: note.data.id, customerId };
    const badLines = draft("sales_createInvoice", {
      ...source, warehouseCode: "MAIN-123",
      lines: [{ itemCode: "UNKNOWN", quantity: "1", unitPrice: "49" }, { quantity: "1", unitPrice: "49" }],
    });
    expect((await badLines.preview()).warningKeys).toEqual(expect.arrayContaining([
      "ai.error.COMPLIANCE_BUYER_ADDRESS_INVALID", "ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED",
      "ai.error.ITEM_NOT_FOUND", "ai.error.DESCRIPTION_REQUIRED", "ai.error.WAREHOUSE_NOT_FOUND",
    ]));
    const bad = draft("sales_createInvoice", { ...source, warehouseCode: "WH2", notes: today });
    expect((await bad.preview()).warningKeys).toEqual(expect.arrayContaining([
      "ai.error.COMPLIANCE_BUYER_ADDRESS_INVALID", "ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED", "ai.error.INSUFFICIENT_STOCK",
    ]));
    await expect(bad.post()).rejects.toMatchObject({ code: "COMPLIANCE_BUYER_ADDRESS_INVALID" });
    expect(await prisma.salesInvoice.count({ where: { companyId } })).toBe(0);
    await prisma.party.update({ where: { id: customerId }, data: {
      streetName: "Buyer street", city: "Riyadh", district: "District", postalCode: "12211", buildingNumber: "1234",
    } });
    const ready = { ...source, warehouseCode: "المستودع الرئيسي", actualDeliveryDate: today };
    expect(() => draft("sales_createInvoice", { ...ready, actualDeliveryDate: "2026-02-30" })).toThrow();
    const invented = draft("sales_createInvoice", { ...ready, warehouseCode: "MAIN-123" });
    expect((await invented.preview()).warningKeys).toContain("ai.error.WAREHOUSE_NOT_FOUND");
    await expect(invented.post()).rejects.toMatchObject({ code: "WAREHOUSE_NOT_FOUND" });
    expect(await prisma.salesInvoice.count({ where: { companyId } })).toBe(0);
    expect((await draft("sales_createInvoice", { ...ready, warehouseCode: warehouseId }).preview()).warningKeys).toBeUndefined();
    const wrongLine = draft("sales_createInvoice", { ...ready, lines: [{ ...lines[0], unitPrice: "52" }] });
    expect((await wrongLine.preview()).warningKeys).toContain("ai.error.ORDER_LINE_MISMATCH");
    const invoice = draft("sales_createInvoice", ready);
    const preview = await invoice.preview();
    expect(preview.warningKeys).toBeUndefined();
    expect(preview.fields).toContainEqual({ labelKey: "ai.col.total", value: "2817.50" });
    const posted = await invoice.post();
    const invoiceId = String(posted.data.id);
    const stored = await invoices.get(companyId, invoiceId);
    expect(stored).toMatchObject({ actualDeliveryDate: today, goodsDeliveryNote: { id: note.data.id }, salesOrder: { id: order.data.id } });
    expect((await orders.get(companyId, String(order.data.id))).lines[0]!.invoicedQuantity).toBe("50.0000");
    expect((await invoice.preview()).warningKeys).toContain("ai.error.INVALID_STATE");
    const returnArgs = { invoice: invoiceId, lines: [{ itemCode: "SKU", quantity: "10" }] };
    const unconfirmed = draft("sales_createCreditNote", returnArgs);
    await expect(unconfirmed.post()).rejects.toMatchObject({ code: "RETURN_CONFIRMATION_REQUIRED" });
    const credit = draft("sales_createCreditNote", { ...returnArgs, returnConfirmed: true });
    expect((await credit.preview()).warningKeys).toBeUndefined();
    const receipt = await credit.post();
    expect((await invoices.get(companyId, String(receipt.data.id))).originalInvoiceId).toBe(invoiceId);
    const excessive = draft("sales_createCreditNote", { invoice: invoiceId, lines: [{ itemCode: "SKU", quantity: "41" }], returnConfirmed: true });
    await expect(excessive.post()).rejects.toMatchObject({ code: "OVER_RETURN" });
    expect((await prisma.itemWarehouseStock.findFirstOrThrow({ where: { companyId, warehouseId, itemId } })).quantity.toString()).toBe("16");
    expect(await prisma.goodsDeliveryNote.count({ where: { companyId } })).toBe(1);
    expect(await prisma.salesInvoice.count({ where: { companyId } })).toBe(2);
  }, 30_000);

  it.each(["approval", "manual"] as const)("recovers a partially approved sale through %s and restarts at the return", async (route) => {
    // Reconstruct the chat service for every request. No process-local plan,
    // previous model instance or in-memory approval result can carry it forward.
    const quantity = async () => (await prisma.itemWarehouseStock.findFirstOrThrow({
      where: { companyId, warehouseId, itemId },
    })).quantity.toNumber();
    const before = await quantity();
    const customer = await parties.create({
      name: "QA " + route, kind: "CUSTOMER", vatNumber: "399999999800003",
      streetName: "Street", district: "District", city: "City", buildingNumber: "2222", postalCode: "12211",
    }, actor, newId());
    const customerId = customer.id;
    const order = await draft("sales_createOrder", {
      customerId, lines: [{ itemCode: "SKU", quantity: "5", unitPrice: "49" }],
    }).post();
    const orderId = String(order.data.id);
    const events: ChatEvent[] = [];
    const emit = (event: ChatEvent) => { events.push(event); };
    const prompt = "سجل تسليم ٥ قطع ومردود قطعتين";
    await chat([
      { toolCalls: [{ name: "load_tools", args: { section: "sales" } }] },
      { toolCalls: [{ name: "sales_createDeliveryNote", args: { order: orderId } }] },
      { text: "راجع سند التسليم." },
    ]).send(actor, { text: prompt, mode: "review", locale: "ar" }, emit);
    const conversationId = events.find((e) => e.type === "conversation")!.id;
    const read = () => chat().get(actor, conversationId);
    const initial = await read();
    expect(initial.plans).toHaveLength(1);
    const plan = initial.plans[0]!;
    const outline = events.findIndex((e) => e.type === "plans" && e.plans[0]?.steps.length === 3);
    expect(outline).toBeGreaterThanOrEqual(0);
    expect(outline).toBeLessThan(events.findIndex((e) => e.type === "proposed"));
    expect(plan.steps.map((s) => [s.tool, s.status])).toEqual([
      ["sales_createDeliveryNote", "PROPOSED"], ["sales_createInvoice", "BLOCKED"], ["sales_createCreditNote", "BLOCKED"],
    ]);
    expect(plan.steps[1]!.warningKeys).toEqual(expect.arrayContaining(["ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED", "ai.error.WAREHOUSE_REQUIRED"]));
    const approve = async (key: string, script: ScriptedReply[]) => {
      const { revision } = await chat().itemForm(actor, conversationId, key);
      await chat(script).decide(actor, { conversationId, decisions: { [key]: "approve" }, versions: { [key]: revision }, locale: "ar" }, emit);
      expect(events.some((e) => e.type === "outcome" && e.outcome.key === key && e.outcome.status === "EXECUTED")).toBe(true);
    };
    await approve("c1", [
      { toolCalls: [{ name: "sales_createInvoice", args: { customerId } }] },
      { text: "حدد تاريخ التوريد والمستودع." },
    ]);
    const note = await prisma.goodsDeliveryNote.findFirstOrThrow({ where: { companyId, salesOrderId: orderId } });
    expect(await quantity()).toBe(before);
    const afterDelivery = await read();
    expect(afterDelivery.plans[0]!.steps[1]).toMatchObject({
      key: "c2", status: "BLOCKED", fallbackPath: `/sales/invoices/new?order=${orderId}&deliveryNote=${note.id}`,
    });
    const invoiceForm = await chat().itemForm(actor, conversationId, "c2");
    expect(invoiceForm.args).toMatchObject({ goodsDeliveryNoteId: note.id });
    const prepareReturn: ScriptedReply[] = [
      { toolCalls: [{ name: "sales_createCreditNote", args: { lines: [{ itemCode: "SKU", quantity: "2" }] } }] },
      { text: "أكد استلام المرتجع." },
    ];
    if (route === "approval") {
      const edited = await chat().reviseItem(actor, conversationId, "c2", {
        ...(invoiceForm.args as object), actualDeliveryDate: today, warehouseCode: "WH1",
      }, "ar", invoiceForm.revision);
      expect(edited.preview.warningKeys).toBeUndefined();
      await chat().recheck(actor, conversationId, "ar");
      expect((await read()).plans[0]!.steps[1]!.status).toBe("PROPOSED");
      await approve("c2", prepareReturn);
    } else {
      const line = (await orders.get(companyId, orderId)).lines[0]!;
      const direct = await invoices.createInvoice({
        invoiceDate: now, actualDeliveryDate: now, customerId, goodsDeliveryNoteId: note.id,
        lines: [{ itemId, warehouseId, salesOrderLineId: line.id, quantity: "5", unitPrice: "49", taxCodeId: line.taxCodeId }],
      }, actor, newId(), newId());
      await chat().recheck(actor, conversationId, "ar");
      // Reopening the review must not make the retired draft eligible again.
      await chat().recheck(actor, conversationId, "ar");
      const verified = await read();
      expect(verified.plans[0]!.steps[1]).toMatchObject({ status: "EXECUTED", verifiedInvoice: { id: direct.id } });
      expect(verified.messages.flatMap((m) => m.changes).find((c) => c.key === "c2")?.status).toBe("SKIPPED");
      await chat(prepareReturn).resume(actor, conversationId, "ar", emit);
    }
    const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { companyId, goodsDeliveryNoteId: note.id } });
    expect(invoice.salesOrderId).toBe(orderId);
    expect(await quantity()).toBe(before - 5);
    const returnForm = await chat().itemForm(actor, conversationId, "c3");
    expect(returnForm.args).toMatchObject({ invoice: invoice.id });
    expect((await read()).plans[0]!.steps[2]!.warningKeys).toContain("ai.error.RETURN_CONFIRMATION_REQUIRED");
    await chat().reviseItem(actor, conversationId, "c3", { ...(returnForm.args as object), returnConfirmed: true }, "ar", returnForm.revision);
    await approve("c3", [{ text: "اكتملت العملية." }]);
    await expect(chat().decide(actor, {
      conversationId, decisions: { c3: "approve" }, locale: "ar",
    }, emit)).rejects.toThrow("NOTHING_TO_DECIDE");
    const done = await read();
    expect(done.plans).toHaveLength(1);
    expect(done.plans[0]!.id).toBe(plan.id);
    expect(done.plans[0]!.steps.map((s) => s.id)).toEqual(plan.steps.map((s) => s.id));
    expect(done.plans[0]!.steps.map((s) => s.status)).toEqual(["EXECUTED", "EXECUTED", "EXECUTED"]);
    expect(done.plans[0]!.steps.map((s) => s.link?.path)).toEqual([
      `/sales/delivery-notes/${note.id}`, `/sales/invoices/${invoice.id}`, expect.stringMatching(/^\/sales\/invoices\//),
    ]);
    expect(await quantity()).toBe(before - 3);
    expect(await prisma.goodsDeliveryNote.count({ where: { companyId, salesOrderId: orderId } })).toBe(1);
    expect(await prisma.salesInvoice.count({ where: { companyId, goodsDeliveryNoteId: note.id } })).toBe(1);
    expect(await prisma.salesInvoice.count({ where: { companyId, originalInvoiceId: invoice.id, documentType: "CREDIT_NOTE" } })).toBe(1);
  }, 30_000);
});
