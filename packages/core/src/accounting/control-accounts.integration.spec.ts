import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AssetCategoryService } from "../fixed-assets/asset-category.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { PartyService } from "../parties/party.service.js";
import { PrismaAccountingEngine } from "./accounting-engine.service.js";
import { ChartOfAccountsService } from "./chart-of-accounts.service.js";
import { ControlAccountError, listManualControlEntries } from "./control-accounts.js";
import { PrismaNumberingService } from "./numbering.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Control accounts — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const chart = new ChartOfAccountsService(prisma, audit);
  const mappings = new AccountMappingService(prisma, audit);
  const categories = new AssetCategoryService(prisma, audit);
  const parties = new PartyService(prisma, audit);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const companyId = newId();
  const actor = { id: "tester", companyId };

  let periodId: string;
  let receivable: string;
  let revenue: string;
  let customers: string;

  const account = async (code: string, type: "ASSET" | "REVENUE", isPostable: boolean): Promise<string> =>
    (await chart.create({ code, name: `Control ${code}`, type, isPostable }, actor, newId())).id;

  const post = (sourceModule: string, debitId: string, controlOverrideReason?: string) =>
    engine.postEntry({
      companyId,
      fiscalPeriodId: periodId,
      entryDate: new Date(),
      postingDate: new Date(),
      currency: "SAR",
      lines: [{ accountId: debitId, debit: "100" }, { accountId: revenue, credit: "100" }],
      sourceModule,
      sourceDocumentType: sourceModule === "manual" ? "manual" : "sales_invoice",
      sourceDocumentId: newId(),
      actorId: actor.id,
      correlationId: newId(),
      idempotencyKey: newId(),
      ...(controlOverrideReason !== undefined ? { controlOverrideReason } : {}),
    });

  const source = async (id: string): Promise<string | null> => (await prisma.account.findUniqueOrThrow({ where: { id } })).controlSource;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Control Test ${companyId}`, defaultCurrency: "SAR" } });
    const year = new Date().getUTCFullYear();
    const range = { startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) };
    const fiscalYear = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: `FY${year}`, ...range } });
    periodId = (await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, ...range } })).id;
    receivable = await account("1100", "ASSET", true);
    revenue = await account("4100", "REVENUE", true);
    customers = await account("12", "ASSET", false);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("flags a mapped receivable account and refuses a manual line on it", async () => {
    await mappings.set("ACCOUNTS_RECEIVABLE", receivable, actor, newId());
    expect(await source(receivable)).toBe("AR");
    await expect(post("manual", receivable)).rejects.toThrow(ControlAccountError);
    expect(await prisma.journalEntryLine.count({ where: { accountId: receivable } })).toBe(0);
  });

  it("lets the owning module post, and stores no override reason", async () => {
    const result = await post("sales", receivable);
    const entry = await prisma.journalEntry.findUniqueOrThrow({ where: { id: result.journalEntryId } });
    expect(entry.controlOverrideReason).toBeNull();
  });

  it("refuses to reverse that entry by hand without a reason, and accepts one with it", async () => {
    const result = await post("sales", receivable);
    await expect(engine.reverseEntry(result.journalEntryId, "wrong", actor.id, newId())).rejects.toThrow(ControlAccountError);
    await expect(engine.reverseEntry(result.journalEntryId, "wrong", actor.id, newId(), "accountant correction")).resolves.toBeDefined();
  });

  it("accepts a manual entry with a reason, records it, and lists it for review", async () => {
    const result = await post("manual", receivable, "opening balance");
    const rows = await listManualControlEntries(prisma, companyId);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ journalEntryId: result.journalEntryId, overrideReason: "opening balance", controlSource: "AR", debit: "100.00" })]));
  });

  it("flags accounts created for a customer under the mapped ledger group", async () => {
    await mappings.set("CUSTOMER_LEDGER_PARENT", customers, actor, newId());
    await parties.create({ kind: "CUSTOMER", name: "Control customer" }, actor, newId());
    const child = await prisma.account.findFirstOrThrow({ where: { companyId, parentId: customers } });
    expect(child.controlSource).toBe("AR");
  });

  it("keeps the flag on a used account after remapping, and drops it from an unused one", async () => {
    const replacement = await account("1101", "ASSET", true);
    await mappings.set("ACCOUNTS_RECEIVABLE", replacement, actor, newId());
    expect(await source(receivable)).toBe("AR");
    expect(await source(replacement)).toBe("AR");
    await mappings.set("ACCOUNTS_RECEIVABLE", receivable, actor, newId());
    expect(await source(replacement)).toBeNull();
  });

  it("protects new category accounts immediately and releases only the unused ones after a change", async () => {
    const cost = await account("1510", "ASSET", true);
    const replacement = await account("1511", "ASSET", true);
    const contra = await chart.create({ code: "1590", name: "Accumulated", type: "ASSET", isPostable: true, isContra: true }, actor, newId());
    const expense = await chart.create({ code: "6100", name: "Depreciation", type: "EXPENSE", isPostable: true }, actor, newId());
    const category = await categories.create({
      code: "EQP", name: "Equipment", numberPrefix: "EQP", isDepreciable: true, defaultUsefulLifeMonths: 36,
      assetAccountId: cost, accumulatedDepreciationAccountId: contra.id, depreciationExpenseAccountId: expense.id,
    }, actor, newId());
    expect(await source(cost)).toBe("FIXED_ASSETS");
    expect(await source(contra.id)).toBe("FIXED_ASSETS");
    expect(await source(expense.id)).toBeNull();
    await expect(post("manual", cost)).rejects.toThrow(ControlAccountError);
    await post("manual", cost, "approved opening correction");
    await categories.update(category.id, { assetAccountId: replacement, isDepreciable: false }, actor, newId());
    expect(await source(cost)).toBe("FIXED_ASSETS");
    expect(await source(replacement)).toBe("FIXED_ASSETS");
    expect(await source(contra.id)).toBeNull();
  });

  it("prevents mappings and fixed assets claiming the same ledger in either order", async () => {
    const stock = await account("1520", "ASSET", true);
    await mappings.set("INVENTORY", stock, actor, newId());
    const land = { code: "LND", name: "Land", numberPrefix: "LND", isDepreciable: false };
    await expect(categories.create({ ...land, assetAccountId: stock }, actor, newId())).rejects.toMatchObject({ code: "ASSET_ACCOUNT_INVALID" });
    const folder = await account("153", "ASSET", false);
    const cost = await chart.create({ code: "1530", name: "Land cost", type: "ASSET", isPostable: true, parentId: folder }, actor, newId());
    const category = await categories.create({ ...land, assetAccountId: cost.id }, actor, newId());
    await expect(categories.update(category.id, { assetAccountId: stock }, actor, newId())).rejects.toMatchObject({ code: "ASSET_ACCOUNT_INVALID" });
    await expect(mappings.set("INVENTORY", cost.id, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_WRONG_TYPE" });
    await expect(mappings.set("CUSTOMER_LEDGER_PARENT", folder, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_WRONG_TYPE" });
    await expect(mappings.set("POS_CASH_OVER_SHORT", stock, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_WRONG_TYPE" });
    await expect(prisma.$transaction((tx) => mappings.createInTx(tx, "FIXED_ASSET_SALE_CLEARING", cost.id, actor))).rejects.toMatchObject({ code: "ACCOUNT_WRONG_TYPE" });
    const till = await account("1539", "ASSET", false);
    await mappings.set("CASH_ACCOUNTS_PARENT", till, actor, newId());
    await expect(chart.move(folder, till, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_MAPPED" });
    await expect(chart.move(cost.id, till, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_MAPPED" });
    expect((await prisma.account.findUniqueOrThrow({ where: { id: cost.id } })).parentId).toBe(folder);
    expect(await mappings.resolve(prisma, companyId, "INVENTORY")).toBe(stock);
    expect(await source(stock)).toBe("INVENTORY");
    expect(await source(cost.id)).toBe("FIXED_ASSETS");
  });

  it("serializes a category creation racing a new mapping on the same unclaimed account", async () => {
    const id = await account("1540", "ASSET", true);
    const [created, mapped] = await Promise.allSettled([
      categories.create({ code: "BLD", name: "Building", numberPrefix: "BLD", isDepreciable: false, assetAccountId: id }, actor, newId()),
      mappings.set("FIXED_ASSET_SALE_CLEARING", id, actor, newId()),
    ]);
    expect([created.status, mapped.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await prisma.fixedAssetCategory.count({ where: { companyId, assetAccountId: id } })).toBe(created.status === "fulfilled" ? 1 : 0);
    expect(await prisma.accountMapping.count({ where: { companyId, accountId: id } })).toBe(mapped.status === "fulfilled" ? 1 : 0);
  });
});
