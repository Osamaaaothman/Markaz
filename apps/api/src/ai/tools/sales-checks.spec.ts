import type { ToolContext } from "@erp/ai";
import { Prisma, type PrismaClient } from "@erp/db";
import { ambiguousPartyIdentity, partyIdentity } from "./party-input.js";
import { issueWarnings, linkedInvoiceLines, stockReadiness } from "./sales-checks.js";
import { activeWarehouse } from "./warehouse-input.js";
import { Workflow } from "../workflow.js";

describe("AI sales checks", () => {
  it("stops a CR being silently reclassified as VAT even when its shape matches VAT", () => {
    const vatNumber = "399999999800003";
    expect(ambiguousPartyIdentity("السجل التجاري ٣٩٩٩٩٩٩٩٩٨٠٠٠٠٣", { vatNumber })).toBe(true);
    expect(ambiguousPartyIdentity("رقم السجل التجاري ثلاثة وبعدها أصفار", { vatNumber })).toBe(true);
    expect(ambiguousPartyIdentity("CR 399999999800003", { vatNumber, commercialRegistration: "1234567890" })).toBe(true);
    expect(ambiguousPartyIdentity("VAT number", { commercialRegistration: "1234567890" })).toBe(true);
    expect(ambiguousPartyIdentity("الرقم الضريبي والسجل التجاري", { vatNumber })).toBe(false);
    expect(ambiguousPartyIdentity("VAT number", { vatNumber })).toBe(false);
    expect(ambiguousPartyIdentity("Update CR 1234567890", { vatNumber, commercialRegistration: "1234567890" })).toBe(false);
  });

  it("retains a retryable error with other known issues if one preflight query fails", async () => {
    const db = {
      company: { findUnique: () => Promise.resolve({ timezone: "Asia/Riyadh" }) },
      fiscalPeriod: { findFirst: () => Promise.resolve(null) },
      egsUnit: { findMany: () => Promise.reject(new Error("unavailable")) },
    } as unknown as PrismaClient;
    const result = await issueWarnings(db, "company", { customerId: "id", date: "2026-01-01", documentType: "INVOICE" });
    expect(result).toEqual(expect.arrayContaining(["ai.error.CHECK_UNAVAILABLE", "ai.error.NO_OPEN_PERIOD"]));
  });

  it("checks the period, party identity, address and actual supply date together, then clears only the corrected blocker", async () => {
    const company = {
      name: "Test", vatNumber: "399999999900003", streetName: "Street", city: "City",
      countryCode: "SA", district: "District", postalCode: "12211", buildingNumber: "5001",
    };
    const db = {
      company: {
        findUnique: () => Promise.resolve({ timezone: "Asia/Riyadh" }),
        findFirstOrThrow: () => Promise.resolve(company),
      },
      fiscalPeriod: { findFirst: () => Promise.resolve(null) },
      egsUnit: { findMany: () => Promise.resolve([{ id: "unit" }]), findFirst: () => Promise.resolve({ status: "ACTIVE" }) },
      party: { findFirstOrThrow: () => Promise.resolve({ name: "Buyer", vatNumber: "399999999800003", commercialRegistration: "invalid" }) },
    } as unknown as PrismaClient;
    const input = { customerId: "buyer", date: "2026-01-01", documentType: "INVOICE" as const };
    const identityAndPeriod = ["ai.error.NO_OPEN_PERIOD", "ai.error.COMPLIANCE_BUYER_CR_INVALID", "ai.error.COMPLIANCE_BUYER_ADDRESS_INVALID"];
    expect(await issueWarnings(db, "company", input)).toEqual([...identityAndPeriod, "ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED"]);
    expect(await issueWarnings(db, "company", { ...input, actualDeliveryDate: "2026-01-01" })).toEqual(identityAndPeriod);
  });

  it("keeps a spoken correction attached to its explicit identifier type only", () => {
    const previous = "بدنا نضيف له رقم السجل التجاري الخاص فيه رقم السجل التجاري هو يبدا ب 1 وينتهي عفوا يبدا بثلاث وينتهي بثلاث وفي النص اصفر";
    const vatNumber = "300000000000003";
    const commercialRegistration = "0012345678";
    expect(ambiguousPartyIdentity("يا اخي ابدا بالبدايه ثلاثه ومن ثم 13 صفرا ومن ثم ثلاثه", { vatNumber }, previous)).toBe(true);
    expect(ambiguousPartyIdentity("٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣", { vatNumber }, previous)).toBe(true);
    expect(ambiguousPartyIdentity("تصحيح، قصدي الرقم الضريبي 300000000000003", { vatNumber }, previous)).toBe(false);
    expect(ambiguousPartyIdentity("العميل الآخر رقمه 300000000000003", { vatNumber }, previous)).toBe(false);
    expect(ambiguousPartyIdentity("السجل التجاري 300000000000003 والرقم الضريبي 0012345678", { vatNumber, commercialRegistration })).toBe(true);
    expect(ambiguousPartyIdentity("السجل التجاري 0012345678 والرقم الضريبي 300000000000003", { vatNumber, commercialRegistration })).toBe(false);
    expect(ambiguousPartyIdentity("السجل التجاري 0012345678", { commercialRegistration: "1234567890" })).toBe(true);
    expect(partyIdentity.commercialRegistration.parse(commercialRegistration)).toBe("0012345678");
    expect(partyIdentity.vatNumber.safeParse(commercialRegistration).success).toBe(false);
    expect(partyIdentity.commercialRegistration.safeParse(vatNumber).success).toBe(false);
  });

  it("uses only exact active warehouse matches in the current company, never a guessed code", async () => {
    const row = { id: "id1", code: "WH-01", name: "Main", nameAr: "المستودع الرئيسي" };
    const findMany = jest.fn().mockResolvedValue([row]);
    const db = { warehouse: { findMany } } as unknown as PrismaClient;
    for (const selector of ["المستودع الرئيسي", "Main", "WH-01", "id1"]) {
      expect(await activeWarehouse(db, "company", selector)).toMatchObject({ code: "WH-01" });
      const exact = { equals: selector, mode: "insensitive" };
      expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: { companyId: "company", isActive: true, OR: [{ id: selector }, { code: exact }, { name: exact }, { nameAr: exact }] },
        take: 2,
      }));
    }
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([row, { ...row, id: "id2", code: "WH-02" }]);
    await expect(activeWarehouse(db, "company", "MAIN-123")).rejects.toMatchObject({ code: "WAREHOUSE_NOT_FOUND" });
    await expect(activeWarehouse(db, "company", row.nameAr)).rejects.toMatchObject({ code: "WAREHOUSE_REQUIRED" });
    expect(findMany).toHaveBeenCalledTimes(6);
  });

  it("carries fields only from the explicitly replaced draft without mixing customers", () => {
    const invoice = { customerId: "one", goodsDeliveryNoteId: "dn", warehouseCode: "WH-01", actualDeliveryDate: "2026-12-18" };
    const party = { partyId: "one", commercialRegistration: "0012345678", city: "Riyadh" };
    const workflow = new Workflow([], [
      { tool: "sales_createInvoice", args: invoice, itemKey: "c1", status: "PROPOSED", preview: {} },
      { tool: "parties_update", args: party, itemKey: "c2", status: "PROPOSED", preview: {} },
    ]);
    expect(workflow.prepare("sales_createInvoice", { dueDate: "2026-12-31" }, ["c1"])).toEqual({ ...invoice, dueDate: "2026-12-31" });
    expect(workflow.prepare("parties_update", { streetName: "Street" }, ["c2"])).toEqual({ ...party, streetName: "Street" });
    expect(() => workflow.prepare("parties_update", { partyId: "two" }, ["c2"])).toThrow("CHANGE_STALE");
    expect(workflow.prepare("parties_update", { partyId: "two" }, [])).toEqual({ partyId: "two" });
    expect(() => workflow.prepare("sales_createInvoice", { customerId: "two" }, ["c1"])).toThrow("CHANGE_STALE");
  });

  it("rejects a notes-only retry of a blocked invoice and keeps its selected warehouse when the date arrives", () => {
    const invoice = { customerId: "one", warehouseCode: "WH-01", invoiceDate: "2026-12-18" };
    const workflow = new Workflow([], [{
      tool: "sales_createInvoice", args: invoice, itemKey: "c1", status: "PROPOSED",
      preview: { warningKeys: ["ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED"] },
    }]);
    expect(() => workflow.prepare("sales_createInvoice", { notes: "2026-12-18" }, ["c1"])).toThrow("DUPLICATE_STEP");
    expect(workflow.prepare("sales_createInvoice", { actualDeliveryDate: "2026-12-18" }, ["c1"]))
      .toEqual({ ...invoice, actualDeliveryDate: "2026-12-18" });
  });

  it("does not reintroduce the delivery's earlier missing-date check after invoice correction", () => {
    const checks = ["ai.error.COMPLIANCE_SUPPLY_DATE_REQUIRED", "ai.error.WAREHOUSE_REQUIRED"];
    const plan = { id: "sale", goal: "deliver and invoice", steps: [
      { id: "d", tool: "sales_createDeliveryNote", dependsOn: [], attemptKeys: ["c1"] },
      { id: "i", tool: "sales_createInvoice", dependsOn: ["d"], attemptKeys: ["c2"], checks },
    ] };
    const workflow = new Workflow([plan], [
      { tool: "sales_createDeliveryNote", args: {}, status: "EXECUTED", itemKey: "c1", preview: { invoiceWarningKeys: checks },
        result: { data: { id: "delivery", customerId: "buyer" } } },
      { tool: "sales_createInvoice", itemKey: "c2", status: "PROPOSED", preview: {},
        args: { customerId: "buyer", goodsDeliveryNoteId: "delivery", actualDeliveryDate: "2026-12-18", warehouseCode: "WH-01" } },
    ]);
    const step = workflow.views()[0]!.steps[1]!;
    expect(step).toMatchObject({ status: "PROPOSED", warningKeys: [] });
    expect(step).not.toHaveProperty("checks");
    expect(workflow.plans[0]!.steps[1]!.checks).toEqual(checks);
  });

  it("allows a further correction on the current retry without reopening the failed attempt", () => {
    const tool = "sales_createInvoice";
    const args = { customerId: "one", goodsDeliveryNoteId: "delivery" };
    const workflow = new Workflow([], [{ tool, args, itemKey: "c1", status: "FAILED", preview: {}, errorCode: "WAREHOUSE_REQUIRED" }]);
    const next = { ...args, warehouseCode: "WH-01" };
    workflow.replace("c1", { tool, args: next, itemKey: "c2", status: "PROPOSED", preview: {} });
    expect(workflow.prepare(tool, { actualDeliveryDate: "2026-12-18" }, ["c2"]))
      .toEqual({ ...next, actualDeliveryDate: "2026-12-18" });
    expect(() => workflow.prepare(tool, { ...next, actualDeliveryDate: "2026-12-18" }, [])).toThrow("DUPLICATE_STEP");
    expect(() => workflow.assertRetry("c1", next)).toThrow("CHANGE_STALE");
  });

  it("deducts line and legacy header allocations once, then checks the remaining packs in stock units", async () => {
    const ctx = { actor: { companyId: "c" }, can: () => Promise.resolve(true) } as unknown as ToolContext;
    const d = (n: number) => new Prisma.Decimal(n);
    const source = {
      id: "line", itemId: "i", description: "Cable", quantity: d(10), unitPrice: d(80), taxCodeId: "tax",
      deliveredQuantity: d(8), invoicedQuantity: d(3), unitFactor: d(12), unitName: "Box", unitCode: "BOX",
      salesOrder: { companyId: "c", customerId: "buyer", status: "PARTIALLY_INVOICED" },
    };
    const note = {
      id: "dn", number: "DN-1", customerId: "buyer", warehouseId: "WH",
      lines: [3, 2].map((n) => ({ quantity: d(n), salesOrderLineId: source.id, salesOrderLine: source })),
    };
    const findMany = jest.fn().mockResolvedValue([
      { salesOrderLineId: source.id, quantity: d(1), goodsDeliveryNoteId: null, salesInvoice: { goodsDeliveryNoteId: "dn" } },
      { salesOrderLineId: source.id, quantity: d(2), goodsDeliveryNoteId: "dn", salesInvoice: { goodsDeliveryNoteId: null } },
    ]);
    const db = {
      goodsDeliveryNote: { findFirst: () => Promise.resolve(note) }, salesInvoiceLine: { findMany },
      itemWarehouseStock: { findMany: () => Promise.resolve([{ itemId: "i", item: { code: "SKU" }, quantity: d(20), value: d(200) }]) },
    } as unknown as PrismaClient;
    const result = await linkedInvoiceLines(db, ctx, "buyer", "dn", undefined);
    expect(result.lines).toMatchObject([{ salesOrderLineId: "line", quantity: "2" }]);
    expect(result.lines[0]).not.toHaveProperty("unitFactor");
    expect(findMany.mock.calls).toMatchObject([[{
      where: { salesInvoice: { companyId: "c", documentType: "INVOICE", voidRecord: null } },
    }]]);
    expect(await stockReadiness(db, ctx, "WH", result.stockLines)).toEqual({
      warnings: ["ai.error.INSUFFICIENT_STOCK"], fields: [{ labelKey: "ai.col.availableStock", value: "SKU · 24 / 20" }],
    });
    source.invoicedQuantity = d(7);
    expect((await linkedInvoiceLines(db, ctx, "buyer", "dn", undefined)).lines[0]?.quantity).toBe("1");
    source.invoicedQuantity = d(8);
    await expect(linkedInvoiceLines(db, ctx, "buyer", "dn", undefined)).rejects.toMatchObject({ code: "OVER_INVOICED" });
  });

  it("sums repeated item quantities and only discloses balances with stock permission", async () => {
    const ctx = { actor: { companyId: "c" }, can: () => Promise.resolve(false) } as unknown as ToolContext;
    const db = {
      itemWarehouseStock: { findMany: () => Promise.resolve([{
        itemId: "i", item: { code: "SKU" }, quantity: new Prisma.Decimal(4), value: new Prisma.Decimal(40),
      }]) },
    } as unknown as PrismaClient;
    const lines = [{ itemId: "i", quantity: "3" }, { itemId: "i", quantity: "2" }];
    expect(await stockReadiness(db, ctx, "WH", lines)).toEqual({ warnings: ["ai.error.INSUFFICIENT_STOCK"], fields: [] });
    expect((await stockReadiness(db, { ...ctx, can: () => Promise.resolve(true) }, "WH", lines)).fields)
      .toEqual([{ labelKey: "ai.col.availableStock", value: "SKU · 5 / 4" }]);
  });
});
