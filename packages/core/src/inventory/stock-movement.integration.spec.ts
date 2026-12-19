import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { AccountMappingService } from "./account-mapping.service.js";
import { GoodsReceiptService } from "./goods-receipt.service.js";
import { ItemService } from "./item.service.js";
import { StockIssueService } from "./stock-issue.service.js";
import { StockMovementService } from "./stock-movement.service.js";
import { WarehouseService } from "./warehouse.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Stock movements (stock card) — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const mappings = new AccountMappingService(prisma, audit);
  const movements = new StockMovementService(prisma);

  const companyId = newId();
  const actor = { id: "keeper", companyId };
  const cid = (): string => newId();
  const today = new Date();
  const year = today.getUTCFullYear();
  let warehouseId: string;
  let itemId: string;
  let supplierId: string;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Movements Test ${companyId}`, defaultCurrency: "SAR" } });
    const fiscalYear = await prisma.fiscalYear.create({
      data: { id: newId(), companyId, name: `FY${year}-${companyId.slice(0, 6)}`, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    await prisma.fiscalPeriod.create({
      data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    const make = async (code: string, type: string, normalBalance: string): Promise<string> =>
      (await prisma.account.create({ data: { id: newId(), ref: `TEST-${code}-${companyId.slice(0, 6)}`, companyId, code, name: code, type, normalBalance } })).id;
    await mappings.set("INVENTORY", await make("1040", "ASSET", "DEBIT"), actor, cid());
    await mappings.set("GRNI", await make("2010", "LIABILITY", "CREDIT"), actor, cid());
    await mappings.set("PROJECT_ISSUE_EXPENSE", await make("5010", "EXPENSE", "DEBIT"), actor, cid());
    warehouseId = (await new WarehouseService(prisma, audit).create({ code: "W1", name: "Main" }, actor, cid())).id;
    itemId = (await new ItemService(prisma, audit).create({ code: "I1", name: "Item", unit: "EA" }, actor, cid())).id;
    const supplier = await prisma.party.create({ data: { id: newId(), ref: "MOV-SUPPLIER", companyId, name: "Supplier Co", nameAr: "شركة المورد", kind: "COMPANY" } });
    supplierId = supplier.id;
    await new GoodsReceiptService(prisma, engine, mappings, audit).create({ warehouseId, partyId: supplier.id, documentDate: today, lines: [{ itemId, quantity: "10", unitCost: "5" }] }, actor, cid(), newId());
    await new StockIssueService(prisma, engine, mappings, audit).create({ warehouseId, costCenterRef: "Project A", documentDate: today, lines: [{ itemId, quantity: "4" }] }, actor, cid(), newId());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("lists movements newest first with signed quantities and the posting entry number", async () => {
    const page = await movements.list(companyId, {});
    expect(page.data.map((m) => [m.movementType, m.quantity, m.value])).toEqual([
      ["ISSUE", "-4.0000", "20.0000"],
      ["RECEIPT", "10.0000", "50.0000"],
    ]);
    expect(page.data[0]?.entryNumber).toBeTruthy();
    expect(page.pageInfo.hasMore).toBe(false);
    expect(page.data[0]).toMatchObject({ partyName: null, partyNameAr: null });
    expect(page.data[1]).toMatchObject({ partyName: "Supplier Co", partyNameAr: "شركة المورد" });
  });

  it("filters by type, item, and date, and pages with a cursor", async () => {
    expect((await movements.list(companyId, { movementType: "RECEIPT" })).data).toHaveLength(1);
    expect((await movements.list(companyId, { itemId: newId() })).data).toHaveLength(0);
    const day = new Date(Date.UTC(year, today.getUTCMonth(), today.getUTCDate()));
    expect((await movements.list(companyId, { from: day, to: day })).data).toHaveLength(2);
    expect((await movements.list(companyId, { to: new Date(Date.UTC(year - 1, 0, 1)) })).data).toHaveLength(0);

    const first = await movements.list(companyId, { limit: "1" });
    expect(first.pageInfo.hasMore).toBe(true);
    const second = await movements.list(companyId, { limit: "1", cursor: first.pageInfo.nextCursor! });
    expect(second.data[0]?.movementType).toBe("RECEIPT");
    expect(second.data[0]?.partyName).toBe("Supplier Co");
  });

  it("exports oldest first, and never shows another company's movements", async () => {
    expect((await movements.listForExport(companyId, {})).map((m) => m.movementType)).toEqual(["RECEIPT", "ISSUE"]);
    expect((await movements.list(newId(), {})).data).toEqual([]);
    expect((await movements.listForExport(companyId, {}))[0]).toMatchObject({ partyName: "Supplier Co", partyNameAr: "شركة المورد" });
  });

  it("matches the party's role before pagination and applies the same scope to exports", async () => {
    const page = await movements.list(companyId, { supplierId, limit: "1" });
    expect(page.data.map((m) => m.movementType)).toEqual(["RECEIPT"]);
    expect(page.pageInfo.hasMore).toBe(false);
    expect(await movements.listForExport(companyId, { supplierId })).toEqual(page.data);
    expect(await movements.listForExport(companyId, { supplierId, customerId: newId() })).toEqual(page.data);
    expect(await movements.listForExport(companyId, { customerId: supplierId })).toEqual([]);
    expect(await movements.listForExport(companyId, { supplierId, movementType: "ISSUE" })).toEqual([]);
    expect(await movements.listForExport(newId(), { supplierId })).toEqual([]);
  });

  it("finds posted documents by item and party and returns their exact lines on the list", async () => {
    const receipts = new GoodsReceiptService(prisma, engine, mappings, audit);
    const issues = new StockIssueService(prisma, engine, mappings, audit);
    const date = today.toISOString().slice(0, 10);
    const query = { from: date, to: date, warehouseId, search: "i1" };
    const [receipt] = (await receipts.list(companyId, query)).data;
    const [issue] = (await issues.list(companyId, query)).data;
    expect(receipt?.lines).toEqual((await receipts.get(receipt!.id, companyId))?.lines);
    expect(issue?.lines).toEqual((await issues.get(issue!.id, companyId))?.lines);
    expect(receipt?.lines[0]).toMatchObject({ itemCode: "I1", quantity: "10.0000", unit: "EA", value: "50.0000" });
    expect(issue?.lines[0]).toMatchObject({ itemCode: "I1", quantity: "4.0000", unit: "EA", value: "20.0000" });
    expect((await receipts.list(companyId, { search: "المورد" })).data).toHaveLength(1);
    expect((await issues.list(companyId, { search: "project a" })).data).toHaveLength(1);
    for (const service of [receipts, issues]) {
      expect((await service.list(newId(), query)).data).toEqual([]);
      expect((await service.list(companyId, { search: "no match" })).data).toEqual([]);
      expect((await service.list(companyId, { warehouseId: newId() })).data).toEqual([]);
      expect((await service.list(companyId, { to: "2000-01-01" })).data).toEqual([]);
    }
  });

  it("exports the selected movement only, retains filters, and prevents cross-company row access", async () => {
    const all = await movements.listForExport(companyId, {});
    const receipt = all[0]!;
    expect(await movements.listForExport(companyId, { movementId: receipt.id })).toEqual([receipt]);
    expect(await movements.listForExport(newId(), { movementId: receipt.id })).toEqual([]);
    expect(await movements.listForExport(companyId, { movementId: receipt.id, movementType: "ISSUE" })).toEqual([]);
    expect(await movements.listForExport(companyId, { warehouseId, movementType: "RECEIPT" })).toEqual([receipt]);
    expect(await movements.listForExport(companyId, { warehouseId: newId() })).toEqual([]);
    expect(await movements.listForExport(companyId, { limit: "1", cursor: receipt.id })).toEqual(all);
  });
});
