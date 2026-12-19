import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AssetCategoryService } from "../fixed-assets/asset-category.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { BankReconciliationService, type ImportStatementInput } from "./bank-reconciliation.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Bank reconciliation — real database", () => {
  const prisma = new PrismaClient();
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const audit = new PrismaAuditLogger(prisma);
  const chart = new ChartOfAccountsService(prisma, audit);
  const mappings = new AccountMappingService(prisma, audit);
  const service = new BankReconciliationService(prisma, engine, audit);
  const companyId = newId();
  const actor = { id: "bank-test", companyId };
  const year = new Date().getUTCFullYear();
  const day = (n: number): Date => new Date(Date.UTC(year, 0, n));
  const iso = (n: number): string => day(n).toISOString().slice(0, 10);
  let periodId: string;
  let bankId: string;
  let revenueId: string;
  let feesId: string;
  let receivableId: string;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Bank test", defaultCurrency: "SAR" } });
    const startDate = day(1);
    const endDate = new Date(Date.UTC(year, 11, 31));
    const fiscalYear = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: String(year), startDate, endDate } });
    periodId = (await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate, endDate } })).id;
    const account = async (code: string, type: AccountType, parentId?: string): Promise<string> =>
      (await chart.create({ code, name: code, type, isPostable: true, parentId }, actor, newId())).id;
    const banks = await chart.create({ code: "10", name: "Banks", type: "ASSET", isPostable: false }, actor, newId());
    await mappings.set("BANK_ACCOUNTS_PARENT", banks.id, actor, newId());
    bankId = await account("1020", "ASSET", banks.id);
    receivableId = await account("1200", "ASSET");
    revenueId = await account("4000", "REVENUE");
    feesId = await account("5300", "EXPENSE");
    await mappings.set("ACCOUNTS_RECEIVABLE", receivableId, actor, newId());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Dr bank / Cr revenue (or the reverse for money out).
  async function post(amount: string, date: Date, moneyIn = true): Promise<string> {
    const result = await engine.postEntry({
      companyId, fiscalPeriodId: periodId, entryDate: date, postingDate: date, currency: "SAR",
      lines: [
        { accountId: moneyIn ? bankId : revenueId, debit: amount },
        { accountId: moneyIn ? revenueId : bankId, credit: amount },
      ],
      sourceModule: "test", sourceDocumentType: "bank_test", sourceDocumentId: newId(), actorId: actor.id, correlationId: newId(), idempotencyKey: newId(),
    });
    return (await prisma.journalEntryLine.findFirstOrThrow({ where: { journalEntryId: result.journalEntryId, accountId: bankId } })).id;
  }

  const csv = (rows: [string, string, string][], closing: string): ImportStatementInput => ({
    accountId: bankId,
    fileName: "jan.csv",
    format: "CSV",
    mapping: { date: "d", dateOrder: "YMD", amount: "a", description: "t" },
    rows: rows.map(([d, a, t]) => ({ d, a, t })),
    closingBalance: closing,
  });

  it("imports once, matches, posts the missing fee and reconciles to zero difference", async () => {
    const depositA = await post("100", day(3));
    const depositB = await post("200", day(4));
    const depositC = await post("300", day(4));
    await post("40", day(20), false); // a cheque the bank has not paid yet

    const statement = csv([[iso(3), "100", "Customer A"], [iso(5), "500", "Two cheques"], [iso(6), "-15", "STC fee"], [iso(6), "-15", "STC fee"]], "570");
    await expect(service.importStatement({ ...statement, accountId: receivableId }, actor, newId())).rejects.toMatchObject({ code: "ACCOUNT_INVALID" });
    await expect(service.importStatement(statement, actor, newId())).resolves.toMatchObject({ imported: 4, skipped: 0 });
    await expect(service.importStatement(statement, actor, newId())).resolves.toMatchObject({ imported: 0, skipped: 4 });

    await expect(service.autoMatch(bankId, actor, newId())).resolves.toEqual({ matched: 1 });
    let unmatched = (await service.listLines(companyId, bankId, "UNMATCHED")).data;
    const cheques = unmatched.find((l) => l.amount === "500.0000")!;
    await expect(service.match(cheques.id, [depositB], actor, newId())).rejects.toMatchObject({ code: "AMOUNT_MISMATCH" });
    await service.match(cheques.id, [depositB, depositC], actor, newId());
    await expect(service.match(cheques.id, [depositA], actor, newId())).rejects.toMatchObject({ code: "ALREADY_MATCHED" });

    await service.createRule({ contains: "stc", direction: "OUT", counterAccountId: feesId }, actor, newId());
    unmatched = (await service.listLines(companyId, bankId, "UNMATCHED")).data;
    expect(unmatched).toHaveLength(2);
    expect(unmatched[0]!.suggestedRule?.counterAccountId).toBe(feesId);
    const asset = await chart.create({ code: "1510", name: "Land", type: "ASSET", isPostable: true }, actor, newId());
    await new AssetCategoryService(prisma, audit).create(
      { code: "LND", name: "Land", numberPrefix: "LND", isDepreciable: false, assetAccountId: asset.id },
      actor, newId(),
    );
    await expect(service.createEntry(unmatched[0]!.id, { counterAccountId: asset.id }, actor, newId(), newId())).rejects.toMatchObject({ code: "COUNTER_ACCOUNT_CONTROL" });
    await expect(service.createEntry(unmatched[0]!.id, { counterAccountId: receivableId }, actor, newId(), newId())).rejects.toMatchObject({ code: "COUNTER_ACCOUNT_CONTROL" });
    const key = newId();
    const first = await service.createEntry(unmatched[0]!.id, { counterAccountId: feesId }, actor, newId(), key);
    await expect(service.createEntry(unmatched[0]!.id, { counterAccountId: feesId }, actor, newId(), key)).resolves.toEqual(first);
    await expect(service.createEntry(unmatched[1]!.id, { counterAccountId: feesId }, actor, newId(), key)).rejects.toMatchObject({ code: "LEDGER_LINE_INVALID" });
    await service.createEntry(unmatched[1]!.id, { counterAccountId: feesId }, actor, newId(), newId());

    // book = 600 - 40 - 30 = 530; statement 570 + deposits 0 - payments 40 = 530.
    const report = await service.report(companyId, bankId, day(31));
    expect(report).toMatchObject({ bookBalance: "530.0000", statementBalance: "570.0000", outstandingPayments: "40.0000", difference: "0.0000", unmatchedStatementCount: 0 });
    expect((await new TrialBalanceService(prisma).compute(companyId)).isBalanced).toBe(true);

    await service.unmatch(cheques.id, actor, newId());
    expect((await service.report(companyId, bankId, day(31))).outstandingDeposits).toBe("500.0000");
  });

  it("does not let another company read or match these lines", async () => {
    const other = { id: "intruder", companyId: newId() };
    await prisma.company.create({ data: { id: other.companyId, name: "Other", defaultCurrency: "SAR" } });
    const line = (await service.listLines(companyId, bankId, "ALL")).data[0]!;
    expect((await service.listLines(other.companyId, bankId, "ALL")).data).toHaveLength(0);
    await expect(service.candidates(other.companyId, line.id)).rejects.toMatchObject({ code: "LINE_NOT_FOUND" });
    await expect(service.unmatch(line.id, other, newId())).rejects.toMatchObject({ code: "LINE_NOT_FOUND" });
    await expect(service.report(other.companyId, bankId, day(31))).rejects.toMatchObject({ code: "ACCOUNT_NOT_FOUND" });
  });
});
