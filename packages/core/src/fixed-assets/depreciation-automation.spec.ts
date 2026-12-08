import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { AssetCategoryService } from "./asset-category.service.js";
import { DepreciationAutomationService } from "./depreciation-automation.service.js";
import { DepreciationRunService } from "./depreciation-run.service.js";
import { FixedAssetService } from "./fixed-asset.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Automatic depreciation — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const chart = new ChartOfAccountsService(prisma, audit);
  const categories = new AssetCategoryService(prisma, audit);
  const assets = new FixedAssetService(prisma, engine, new AccountMappingService(prisma, audit), audit);
  const today = () => new Date(Date.UTC(2026, 4, 10)); // 10 May 2026: January to April are complete
  const runs = new DepreciationRunService(prisma, engine, audit, today);
  const automation = new DepreciationAutomationService(prisma, runs, audit, today);
  const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));

  // February has no fiscal period, which is what a locked month looks like to a posting.
  async function company() {
    const companyId = newId();
    const actor = { id: "fa-clerk", companyId };
    await prisma.company.create({ data: { id: companyId, name: `Auto ${companyId}`, defaultCurrency: "SAR" } });
    const fy = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: `FY2026-${companyId.slice(-6)}`, startDate: d(2026, 1, 1), endDate: d(2026, 12, 31) } });
    for (const m of [1, 3, 4, 5]) {
      await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fy.id, periodNumber: m, startDate: d(2026, m, 1), endDate: new Date(Date.UTC(2026, m, 0)) } });
    }
    const make = async (code: string, type: AccountType, isContra = false) => (await chart.create({ code, name: code, type, isPostable: true, isContra }, actor, newId())).id;
    const bank = await make("1010", "ASSET");
    const category = await categories.create(
      { code: "VEH", name: "Vehicles", numberPrefix: "VEH", isDepreciable: true, defaultUsefulLifeMonths: 12, defaultResidualPercent: "0", assetAccountId: await make("1210", "ASSET"), accumulatedDepreciationAccountId: await make("1219", "ASSET", true), depreciationExpenseAccountId: await make("6210", "EXPENSE") },
      actor,
      newId(),
    );
    const draft = await assets.createDraft({ name: "Van", categoryId: category.id, acquisitionDate: d(2026, 1, 1), inServiceDate: d(2026, 1, 1), acquisitionCost: "12000" }, actor, newId());
    await assets.capitalize(draft.id, bank, actor, newId(), newId());
    return { companyId, actor };
  }
  const enable = (actor: { id: string; companyId: string }, dayOfMonth = 5) =>
    automation.saveSettings({ autoEnabled: true, dayOfMonth, notifyEmail: null, notifyLanguage: "ar" }, actor, newId());

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("does nothing while off or before the chosen day", async () => {
    const t = await company();
    expect(await automation.runDue(t.companyId, newId())).toEqual([]);
    await enable(t.actor, 11);
    expect(await automation.runDue(t.companyId, newId())).toEqual([]);
    expect(await runs.list(t.companyId)).toEqual([]);
  });

  it("posts every completed month, skips the locked one, and a second tick adds nothing", async () => {
    const t = await company();
    await enable(t.actor);
    const events = await automation.runDue(t.companyId, newId());
    expect(events.map((e) => [e.periodMonth, e.outcome])).toEqual([[1, "POSTED"], [2, "SKIPPED_LOCKED"], [3, "POSTED"], [4, "POSTED"]]);
    expect(await automation.runDue(t.companyId, newId())).toEqual([]);
    const posted = await runs.list(t.companyId);
    expect(posted).toHaveLength(3);
    // February is inside March's catch-up: 120 days of 365 in total.
    expect(posted.reduce((sum, r) => sum + Number(r.totalAmount), 0)).toBeCloseTo((12000 * 120) / 365, 1);
  });

  it("does not re-post a month the accountant reversed", async () => {
    const t = await company();
    await enable(t.actor);
    await automation.runDue(t.companyId, newId());
    const [latest] = await runs.list(t.companyId);
    await runs.reverse(latest!.id, "wrong", t.actor, newId(), newId());
    const events = await automation.runDue(t.companyId, newId());
    expect(events.map((e) => [e.periodMonth, e.outcome])).toEqual([[4, "STOPPED_REVERSED"]]);
    expect((await runs.list(t.companyId)).filter((r) => r.status === "POSTED")).toHaveLength(2);
  });
});
