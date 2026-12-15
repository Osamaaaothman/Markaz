import { SalesInvoiceService } from "../sales/sales-invoice.service.js";
import { TaxCodeService } from "../purchasing/tax-code.service.js";
import { FixedAssetSaleService } from "./asset-sale.service.js";
import { Prisma, PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { PartyService } from "../parties/party.service.js";
import { AssetCategoryService } from "./asset-category.service.js";
import { FixedAssetChangeService } from "./asset-change.service.js";
import { DepreciationRunService } from "./depreciation-run.service.js";
import { projectedSchedule, type DepreciationProfile } from "./depreciation.js";
import { FixedAssetDisposalService } from "./disposal.service.js";
import { FixedAssetReportsService } from "./fixed-asset-reports.service.js";
import { FixedAssetService, type FixedAssetDetailsInput } from "./fixed-asset.service.js";

const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const dec = (v: number | string) => new Prisma.Decimal(v);

const profile = (over: Partial<DepreciationProfile>): DepreciationProfile => ({
  acquisitionCost: dec(10000),
  residualValue: dec(1000),
  usefulLifeMonths: 36,
  inServiceDate: d(2026, 1, 1),
  openingAccumulatedDepreciation: dec(0),
  openingAsOfDate: null,
  isDepreciable: true,
  minorUnitDigits: 2,
  ...over,
});
const total = (p: DepreciationProfile) => projectedSchedule(p).reduce((sum, r) => sum.plus(r.amount), dec(0)).toFixed(2);

describe("depreciation methods", () => {
  it("declining balance ends exactly on the residual value, front loaded", () => {
    for (const switchToStraightLine of [true, false]) {
      const p = profile({ method: "DECLINING_BALANCE", decliningRatePercent: dec(40), switchToStraightLine });
      expect(total(p)).toBe("9000.00");
      const rows = projectedSchedule(p);
      expect(Number(rows[0]!.amount)).toBeGreaterThan(Number(rows[13]!.amount));
    }
  });

  it("units of production follows recorded usage and never passes the depreciable amount", () => {
    const usage = [{ date: d(2026, 1, 31), units: dec(250) }, { date: d(2026, 3, 31), units: dec(900) }];
    const p = profile({ method: "UNITS_OF_PRODUCTION", expectedUnits: dec(1000), usage });
    const rows = projectedSchedule(p);
    expect(rows.map((r) => r.amount)).toEqual(["2250.0000", "6750.0000"]);
    expect(total(p)).toBe("9000.00");
  });
});

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Changes to an asset in service — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const mappings = new AccountMappingService(prisma, audit);
  const chart = new ChartOfAccountsService(prisma, audit);
  const categories = new AssetCategoryService(prisma, audit);
  const assets = new FixedAssetService(prisma, engine, mappings, audit);
  const runs = new DepreciationRunService(prisma, engine, audit, () => d(2026, 12, 31));
  const changes = new FixedAssetChangeService(prisma, engine, mappings, audit);
  const reports = new FixedAssetReportsService(prisma);
  const trial = new TrialBalanceService(prisma);
  const disposals = new FixedAssetDisposalService(prisma, engine, mappings, audit);

  async function company(over: Partial<FixedAssetDetailsInput> = {}) {
    const companyId = newId();
    const actor = { id: "fa-clerk", companyId };
    await prisma.company.create({ data: { id: companyId, name: `Changes ${companyId}`, defaultCurrency: "SAR" } });
    const fy = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: `FY2026-${companyId.slice(-6)}`, startDate: d(2026, 1, 1), endDate: d(2026, 12, 31) } });
    for (let m = 1; m <= 12; m++) {
      await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fy.id, periodNumber: m, startDate: d(2026, m, 1), endDate: new Date(Date.UTC(2026, m, 0)) } });
    }
    const make = async (code: string, type: AccountType, isContra = false) => (await chart.create({ code, name: code, type, isPostable: true, isContra }, actor, newId())).id;
    const bank = await make("1010", "ASSET");
    await mappings.set("FIXED_ASSET_IMPAIRMENT_LOSS", await make("6295", "EXPENSE"), actor, newId());
    const category = await categories.create(
      { code: "VEH", name: "Vehicles", numberPrefix: "VEH", isDepreciable: true, defaultUsefulLifeMonths: 12, defaultResidualPercent: "0", assetAccountId: await make("1210", "ASSET"), accumulatedDepreciationAccountId: await make("1219", "ASSET", true), depreciationExpenseAccountId: await make("6210", "EXPENSE") },
      actor,
      newId(),
    );
    const draft = await assets.createDraft({ name: "Fleet", categoryId: category.id, acquisitionDate: d(2026, 1, 1), inServiceDate: d(2026, 1, 1), acquisitionCost: "12000", ...over }, actor, newId());
    await assets.capitalize(draft.id, bank, actor, newId(), newId());
    return { companyId, actor, bank, id: draft.id };
  }
  type T = Awaited<ReturnType<typeof company>>;
  const run = (t: T, month: number) => runs.post({ periodYear: 2026, periodMonth: month }, t.actor, newId(), newId());
  const get = async (t: T, id = t.id) => (await assets.get(id, t.companyId))!;
  const agree = async (t: T) => {
    expect((await trial.compute(t.companyId)).isBalanced).toBe(true);
    for (const asOf of [d(2026, 1, 31), d(2026, 12, 31)]) expect((await reports.reconciliation(t.companyId, asOf)).isReconciled).toBe(true);
  };
  const fails = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("adds cost prospectively: refused until depreciated to date, history untouched, register still agrees", async () => {
    const t = await company();
    const input = { effectiveDate: d(2026, 2, 1), amount: "3000", sourceAccountId: t.bank };
    await fails(changes.addCost(t.id, input, t.actor, newId(), newId()), "NOT_DEPRECIATED_TO_DATE");
    const january = await run(t, 1);
    const key = newId();
    await changes.addCost(t.id, input, t.actor, newId(), key);
    await changes.addCost(t.id, input, t.actor, newId(), key);
    expect((await runs.get(january.id, t.companyId))?.canReverse).toBe(false);
    expect((await get(t)).acquisitionCost).toBe("15000.0000");
    await fails(runs.reverse(january.id, "no", t.actor, newId(), newId()), "RUN_HAS_ASSET_CHANGE");
    await run(t, 12);
    expect((await get(t)).netBookValue).toBe("0.0000");
    await agree(t);
    const movement = await reports.movement(t.companyId, d(2026, 1, 1), d(2026, 12, 31));
    expect(movement.totals.costAdditions).toBe("15000.0000");
    expect(movement.totals.costClosing).toBe("15000.0000");
  });

  it("changes the remaining life and impairs, ending on the new terms", async () => {
    const t = await company();
    await run(t, 1);
    await changes.changeEstimate(t.id, { effectiveDate: d(2026, 2, 1), remainingLifeMonths: 5 }, t.actor, newId());
    await changes.impair(t.id, { effectiveDate: d(2026, 2, 1), amount: "1000", note: "damaged" }, t.actor, newId(), newId());
    await run(t, 6);
    const asset = await get(t);
    expect(asset.netBookValue).toBe("0.0000");
    expect(asset.status).toBe("FULLY_DEPRECIATED");
    await agree(t);
  });

  it("pauses (skipped by runs) and extends the life by the paused months", async () => {
    const t = await company();
    await run(t, 1);
    await changes.pause(t.id, { effectiveDate: d(2026, 2, 1) }, t.actor, newId());
    await fails(run(t, 3), "NOTHING_TO_DEPRECIATE");
    await changes.resume(t.id, { effectiveDate: d(2026, 4, 1), mode: "EXTEND" }, t.actor, newId());
    expect((await get(t)).lastDepreciationDay).toBe("2027-02-28");
    await run(t, 12);
    await agree(t);
  });

  it("splits units with cost and depreciation adding back exactly", async () => {
    const t = await company({ quantity: 3, acquisitionCost: "10000" });
    await run(t, 1);
    const before = await get(t);
    const { newAssetId } = await changes.split(t.id, { effectiveDate: d(2026, 2, 1), quantity: 1 }, t.actor, newId());
    const [left, part] = [await get(t), await get(t, newAssetId)];
    expect(dec(left.acquisitionCost).plus(part.acquisitionCost).toFixed(4)).toBe(before.acquisitionCost);
    expect(dec(left.accumulatedDepreciation).plus(part.accumulatedDepreciation).toFixed(4)).toBe(before.accumulatedDepreciation);
    await run(t, 12);
    expect((await get(t)).netBookValue).toBe("0.0000");
    expect((await get(t, newAssetId)).netBookValue).toBe("0.0000");
    await agree(t);
    const movement = await reports.movement(t.companyId, d(2026, 1, 1), d(2026, 12, 31));
    expect(movement.totals.costAdditions).toBe("10000.0000");
    expect(movement.totals.costClosing).toBe("10000.0000");
  });

  it("sells at a gain through the clearing account, and a voided invoice puts the asset back", async () => {
    const t = await company();
    const make = async (code: string, type: AccountType) => (await chart.create({ code, name: code, type, isPostable: true }, t.actor, newId())).id;
    const clearing = await make("1180", "ASSET");
    await mappings.set("FIXED_ASSET_SALE_CLEARING", clearing, t.actor, newId());
    await mappings.set("FIXED_ASSET_DISPOSAL_GAIN", await make("4900", "REVENUE"), t.actor, newId());
    await mappings.set("ACCOUNTS_RECEIVABLE", await make("1100", "ASSET"), t.actor, newId());
    await mappings.set("VAT_OUTPUT", await make("2100", "LIABILITY"), t.actor, newId());
    const codes = await new TaxCodeService(prisma, audit).addSaudiDefaults(t.actor, newId());
    const buyer = await new PartyService(prisma, audit).create({ name: "Test buyer", kind: "COMPANY" }, t.actor, newId());
    const invoices = new SalesInvoiceService(prisma, engine, mappings, audit, undefined, async () => {}, {
      beforeCreditNote: () => Promise.reject(new Error("Unexpected credit note")),
      afterVoid: (tx, id, actor, correlationId) => disposals.reverseSale(tx, id, actor, correlationId),
    });
    const sales = new FixedAssetSaleService(prisma, invoices, disposals, mappings);
    const { id: invoiceId } = await sales.sell(t.id, {
      saleDate: d(2026, 3, 31), customerId: buyer.id, price: "11000", taxCodeId: codes.find((c) => c.code === "VAT15")!.id,
    }, t.actor, newId(), newId());
    const sold = await get(t);
    expect(sold.status).toBe("DISPOSED");
    // 90 days of 365 on 12,000 were taken first; the rest of the price over book value is the gain.
    expect(sold.disposal!.gainLoss).toBe("1958.9000");
    await agree(t);
    await invoices.voidRejectedInvoice({ invoiceId, reason: "Test rejection" }, t.actor, newId());
    const restored = await get(t);
    expect([restored.status, restored.accumulatedDepreciation, restored.depreciatedThrough, restored.disposal]).toEqual(["ACTIVE", "0.0000", null, null]);
    await agree(t);
  });

  it("splits only remaining production capacity and preserves prior usage on the original asset", async () => {
    const t = await company({ quantity: 2, depreciationMethod: "UNITS_OF_PRODUCTION", expectedUnits: "100" });
    await changes.recordUsage(t.id, d(2026, 1, 15), "20", t.actor, newId());
    const split = () => changes.split(t.id, { effectiveDate: d(2026, 2, 1), quantity: 1 }, t.actor, newId());
    await fails(split(), "NOT_DEPRECIATED_TO_DATE");
    await run(t, 1);
    const { newAssetId } = await split();
    for (const id of [t.id, newAssetId]) await changes.recordUsage(id, d(2026, 2, 10), "20", t.actor, newId());
    await run(t, 2);
    for (const id of [t.id, newAssetId]) expect((await get(t, id)).netBookValue).toBe("2400.0000");
    await agree(t);
  });

  it("depreciates by units only what was used", async () => {
    const t = await company({ depreciationMethod: "UNITS_OF_PRODUCTION", expectedUnits: "100" });
    await changes.recordUsage(t.id, d(2026, 1, 31), "25", t.actor, newId());
    await run(t, 1);
    expect((await get(t)).accumulatedDepreciation).toBe("3000.0000");
    await fails(changes.recordUsage(t.id, d(2026, 1, 31), "30", t.actor, newId()), "DISPOSAL_BEFORE_DEPRECIATED");
    await agree(t);
  });
});
