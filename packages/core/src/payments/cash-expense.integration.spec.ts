import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { CashExpenseService } from "./cash-expense.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Cash expense lines and legacy rollout — real database", () => {
  const prisma = new PrismaClient();
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const service = new CashExpenseService(prisma, engine, new AccountMappingService(prisma, new PrismaAuditLogger(prisma)), new PrismaAuditLogger(prisma));
  const companyId = newId();
  const actor = { id: "cash-expense-test", companyId };
  const today = new Date();
  let periodId: string;
  let cashId: string;
  let rentId: string;
  let travelId: string;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Cash expense test", defaultCurrency: "SAR" } });
    const year = today.getUTCFullYear();
    const startDate = new Date(Date.UTC(year, 0, 1));
    const endDate = new Date(Date.UTC(year, 11, 31));
    const fiscalYear = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: String(year), startDate, endDate } });
    periodId = (await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate, endDate } })).id;
    const account = async (code: string, type: string): Promise<string> => (await prisma.account.create({
      data: { id: newId(), companyId, ref: newId(), code, name: code, type, normalBalance: "DEBIT" },
    })).id;
    cashId = await account("1010", "ASSET");
    rentId = await account("5100", "EXPENSE");
    travelId = await account("5200", "EXPENSE");
  });

  afterAll(async () => { await prisma.$disconnect(); });

  it("posts exact debits by line, preserves cost centres and does not duplicate explicit lines", async () => {
    const result = await service.create({
      cashAccountId: cashId, expenseDate: today,
      lines: [
        { expenseAccountId: rentId, amount: "10.10", costCenterRef: "OFFICE" },
        { expenseAccountId: travelId, amount: "20.20", description: "Travel" },
      ],
    }, actor, newId(), newId());
    const row = await prisma.cashExpense.findFirstOrThrow({ where: { id: result.id, companyId }, include: { lines: true } });
    expect(row.amount.toFixed(4)).toBe("30.3000");
    expect(row.expenseAccountId).toBeNull();
    expect(row.lines).toHaveLength(2);
    expect(row.lines.find((line) => line.expenseAccountId === rentId)?.costCenterRef).toBe("OFFICE");
    const journal = await prisma.journalEntryLine.findMany({ where: { journalEntryId: result.journalEntryId, journalEntry: { companyId } } });
    expect(journal.map((line) => [line.accountId, line.debit.toFixed(4), line.credit.toFixed(4)]))
      .toEqual(expect.arrayContaining([[rentId, "10.1000", "0.0000"], [travelId, "20.2000", "0.0000"], [cashId, "0.0000", "30.3000"]]));
    expect((await new TrialBalanceService(prisma).compute(companyId)).isBalanced).toBe(true);
  });

  it("splits VAT out per line, debits input VAT and credits cash with what was paid", async () => {
    const vatId = (await prisma.account.create({ data: { id: newId(), companyId, ref: newId(), code: "1300", name: "Input VAT", type: "ASSET", normalBalance: "DEBIT" } })).id;
    await prisma.accountMapping.create({ data: { id: newId(), companyId, key: "VAT_INPUT", accountId: vatId } });
    const taxCodeId = (await prisma.taxCode.create({ data: { id: newId(), companyId, code: "S15", name: "VAT 15", rate: "15", treatment: "STANDARD" } })).id;
    const supplier = { supplierName: "Al Noor Stationery", supplierVatNumber: "300000000000003", supplierInvoiceNumber: "A-77", supplierInvoiceDate: today };
    await expect(service.create({ cashAccountId: cashId, expenseDate: today, lines: [{ expenseAccountId: rentId, amount: "115", taxMode: "INCLUSIVE", taxCodeId }] }, actor, newId(), newId()))
      .rejects.toMatchObject({ code: "SUPPLIER_DETAILS_REQUIRED" });
    const result = await service.create({
      cashAccountId: cashId, expenseDate: today,
      lines: [
        { expenseAccountId: rentId, amount: "115", taxMode: "INCLUSIVE", taxCodeId, ...supplier },
        { expenseAccountId: travelId, amount: "10.30", taxMode: "EXCLUSIVE", taxCodeId, ...supplier },
        { expenseAccountId: travelId, amount: "5" },
      ],
    }, actor, newId(), newId());
    const detail = (await service.get(result.id, companyId))!;
    expect(detail.amount).toBe("131.8500");
    expect(detail.lines.map((l) => [l.amount, l.taxAmount, l.total]).sort()).toEqual([
      ["10.3000", "1.5500", "11.8500"], ["100.0000", "15.0000", "115.0000"], ["5.0000", "0.0000", "5.0000"],
    ]);
    const journal = await prisma.journalEntryLine.findMany({ where: { journalEntryId: result.journalEntryId, journalEntry: { companyId } } });
    expect(journal.find((l) => l.accountId === vatId)?.debit.toFixed(4)).toBe("16.5500");
    expect(journal.find((l) => l.accountId === cashId)?.credit.toFixed(4)).toBe("131.8500");
    await expect(service.create({ cashAccountId: cashId, expenseDate: today, lines: [{ expenseAccountId: rentId, amount: "1", taxMode: "INCLUSIVE", ...supplier }] }, actor, newId(), newId()))
      .rejects.toMatchObject({ code: "TAX_CODE_INVALID" });
    await expect(service.create({ cashAccountId: cashId, expenseDate: today, lines: [{ expenseAccountId: rentId, amount: "1", taxMode: "INCLUSIVE", taxCodeId: newId(), ...supplier }] }, actor, newId(), newId()))
      .rejects.toMatchObject({ code: "TAX_CODE_INVALID" });
    // The VAT listing carries the supplier invoice, only for taxed lines, and only for this company.
    const day = new Date(today.toISOString().slice(0, 10));
    const report = await service.vatLines(companyId, day, day);
    expect(report.lines).toHaveLength(2);
    expect(report.lines[0]).toMatchObject({ supplierVatNumber: "300000000000003", supplierInvoiceNumber: "A-77", hasAttachment: false });
    expect([report.totalNet, report.totalTax]).toEqual(["110.3000", "16.5500"]);
    expect((await service.vatLines(newId(), day, day)).lines).toHaveLength(0);
    expect((await new TrialBalanceService(prisma).compute(companyId)).isBalanced).toBe(true);
  });

  it("dual-writes a single account and does not add a second line at commit", async () => {
    const result = await service.create({ cashAccountId: cashId, expenseDate: today, lines: [{ expenseAccountId: rentId, amount: "1.25" }] }, actor, newId(), newId());
    const row = await prisma.cashExpense.findFirstOrThrow({ where: { id: result.id, companyId }, include: { lines: true } });
    expect(row.expenseAccountId).toBe(rentId);
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]!.amount.toFixed(4)).toBe("1.2500");
  });

  it("backfills an old API header inserted after migration at transaction commit", async () => {
    const id = newId();
    await prisma.$transaction(async (tx) => {
      const journal = await engine.postEntry({
        companyId, fiscalPeriodId: periodId, entryDate: today, postingDate: today, currency: "SAR",
        lines: [{ accountId: rentId, debit: "2.50" }, { accountId: cashId, credit: "2.50" }],
        sourceModule: "payments", sourceDocumentType: "cash_expense", sourceDocumentId: id,
        actorId: actor.id, correlationId: newId(), idempotencyKey: newId(),
      }, tx);
      await tx.cashExpense.create({ data: {
        id, companyId, number: `LEGACY-${id}`, expenseDate: today, amount: "2.50", currency: "SAR",
        cashAccountId: cashId, expenseAccountId: rentId, journalEntryId: journal.journalEntryId,
        actorId: actor.id, correlationId: newId(),
      } });
    });
    const lines = await prisma.cashExpenseLine.findMany({ where: { cashExpenseId: id, cashExpense: { companyId } } });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.expenseAccountId).toBe(rentId);
    expect(lines[0]!.amount.toFixed(4)).toBe("2.5000");
  });
});
