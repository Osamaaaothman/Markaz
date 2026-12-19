import { Prisma, type PrismaClient } from "@erp/db";
import { newId, splitTax, type ExpenseTaxMode } from "@erp/shared";
import type { IAccountingEngine, IAuditLogger, JournalLineInput } from "../contracts.js";
import { companyCurrency } from "../accounting/company-currency.util.js";
import { findOpenFiscalPeriod, fiscalYearKeyFor } from "../accounting/fiscal-period.util.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { allocateDocumentNumber } from "../reference.js";

export class CashExpenseError extends Error {
  constructor(
    readonly code:
      | "CASH_ACCOUNT_NOT_FOUND"
      | "CASH_ACCOUNT_INVALID"
      | "EXPENSE_ACCOUNT_NOT_FOUND"
      | "EXPENSE_ACCOUNT_INVALID"
      | "NO_OPEN_PERIOD"
      | "LINES_EMPTY"
      | "COST_CENTER_INVALID"
      | "TAX_CODE_INVALID"
      | "SUPPLIER_DETAILS_REQUIRED",
    message: string,
  ) {
    super(message);
    this.name = "CashExpenseError";
  }
}

export interface CashExpenseLineInput {
  readonly costCenterId?: string | undefined;
  readonly expenseAccountId: string;
  // What was typed: includes the VAT when taxMode is INCLUSIVE, excludes it otherwise.
  readonly amount: string;
  readonly taxMode?: ExpenseTaxMode | undefined;
  readonly taxCodeId?: string | undefined;
  readonly costCenterRef?: string | undefined;
  readonly description?: string | undefined;
  // Required on a taxed line: input VAT is only recorded against a supplier's tax invoice.
  readonly supplierName?: string | undefined;
  readonly supplierVatNumber?: string | undefined;
  readonly supplierInvoiceNumber?: string | undefined;
  readonly supplierInvoiceDate?: Date | undefined;
}

export interface CreateCashExpenseInput {
  readonly expenseDate: Date;
  readonly cashAccountId: string;
  readonly lines: readonly CashExpenseLineInput[];
  readonly description?: string | undefined;
  readonly reference?: string | undefined;
}

export interface CashExpenseActor {
  readonly id: string;
  readonly companyId: string;
}

export interface CashExpenseResult {
  readonly id: string;
  readonly number: string;
  readonly journalEntryId: string;
}

export interface CashExpenseSummary {
  readonly id: string;
  readonly number: string;
  readonly expenseDate: string;
  readonly amount: string;
  readonly currency: string;
  readonly cashAccountCode: string;
  readonly cashAccountName: string;
  readonly cashAccountNameAr: string | null;
  readonly lineCount: number;
  readonly description: string | null;
  readonly reference: string | null;
}

// One posted expense line, as shown on the voucher: which expense account it hit, how much, and
// the cost centre the posting was tagged with (kept as the label frozen at posting time).
export interface CashExpenseLineDetail {
  readonly id: string;
  readonly expenseAccountId: string;
  readonly expenseAccountCode: string;
  readonly expenseAccountName: string;
  readonly expenseAccountNameAr: string | null;
  readonly amount: string;
  readonly taxMode: ExpenseTaxMode;
  readonly taxRate: string;
  readonly taxAmount: string;
  readonly total: string;
  readonly costCenterRef: string | null;
  readonly description: string | null;
  readonly supplierName: string | null;
  readonly supplierVatNumber: string | null;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
}

export interface CashExpenseVatLine {
  readonly id: string;
  readonly cashExpenseId: string | null;
  readonly paymentId: string | null;
  readonly number: string;
  readonly expenseDate: string;
  readonly supplierName: string | null;
  readonly supplierVatNumber: string | null;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
  readonly taxRate: string | null;
  readonly net: string;
  readonly tax: string;
  readonly hasAttachment: boolean;
}

export interface CashExpenseVatReport {
  readonly lines: readonly CashExpenseVatLine[];
  readonly totalNet: string;
  readonly totalTax: string;
}

// A cash expense with everything needed to print it: the summary row plus its posted lines.
export interface CashExpenseDetail extends CashExpenseSummary {
  readonly journalEntryId: string;
  readonly lines: readonly CashExpenseLineDetail[];
}

export interface CashExpenseListQuery {
  readonly cursor?: string | undefined;
  readonly limit?: string | undefined;
}

export interface CashExpenseListPage {
  readonly data: readonly CashExpenseSummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);
const blankToNull = (v: string | null | undefined): string | null => (v?.trim() ? v.trim() : null);

function toSummary(row: {
  id: string;
  number: string;
  expenseDate: Date;
  amount: Prisma.Decimal;
  currency: string;
  description: string | null;
  reference: string | null;
  cashAccount: { code: string; name: string; nameAr: string | null };
  _count: { lines: number };
}): CashExpenseSummary {
  return {
    id: row.id,
    number: row.number,
    expenseDate: dateOnly(row.expenseDate),
    amount: row.amount.toFixed(4),
    currency: row.currency,
    cashAccountCode: row.cashAccount.code,
    cashAccountName: row.cashAccount.name,
    cashAccountNameAr: row.cashAccount.nameAr,
    lineCount: row._count.lines,
    description: row.description,
    reference: row.reference,
  };
}

// A small cash outlay straight to an expense: no supplier, no invoice, nothing to allocate later.
//   Dr expense account (net), Dr input VAT, Cr the petty-cash or bank account the money came out of (total paid)
// Posted the moment it is recorded — there is nothing to reconcile afterwards the way a payment can be.
export class CashExpenseService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly engine: IAccountingEngine,
    private readonly accountMappings: AccountMappingService,
    private readonly audit: IAuditLogger,
  ) {}

  async create(input: CreateCashExpenseInput, actor: CashExpenseActor, correlationId: string, idempotencyKey: string): Promise<CashExpenseResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const cash = await tx.account.findFirst({ where: { id: input.cashAccountId, companyId: actor.companyId } });
      if (!cash) throw new CashExpenseError("CASH_ACCOUNT_NOT_FOUND", "The cash or bank account was not found");
      if (!cash.isPostable || cash.type !== "ASSET") throw new CashExpenseError("CASH_ACCOUNT_INVALID", "Choose a postable asset account for the cash or bank");

      if (input.lines.length < 1) throw new CashExpenseError("LINES_EMPTY", "Add at least one expense line");

      const currency = await companyCurrency(tx, actor.companyId);
      const lines: { expenseAccountId: string; amount: Prisma.Decimal; taxMode: ExpenseTaxMode; taxCodeId: string | null; taxRate: Prisma.Decimal; taxAmount: Prisma.Decimal; costCenterId: string | null; costCenterRef: string | null; description: string | null; supplierName: string | null; supplierVatNumber: string | null; supplierInvoiceNumber: string | null; supplierInvoiceDate: Date | null }[] = [];
      for (const line of input.lines) {
        const expense = await tx.account.findFirst({ where: { id: line.expenseAccountId, companyId: actor.companyId } });
        if (!expense) throw new CashExpenseError("EXPENSE_ACCOUNT_NOT_FOUND", "The expense account was not found");
        if (!expense.isPostable || expense.type !== "EXPENSE") throw new CashExpenseError("EXPENSE_ACCOUNT_INVALID", "Choose a postable expense account");
        const center = line.costCenterId ? await tx.costCenter.findFirst({ where: { id: line.costCenterId, companyId: actor.companyId, isActive: true } }) : null;
        if (line.costCenterId && !center) throw new CashExpenseError("COST_CENTER_INVALID", "Choose an active cost center in this company");
        const taxMode = line.taxMode ?? "NONE";
        if ((taxMode === "NONE") !== !line.taxCodeId) throw new CashExpenseError("TAX_CODE_INVALID", "Choose a tax code for a taxed line only");
        const taxCode = line.taxCodeId ? await tx.taxCode.findFirst({ where: { id: line.taxCodeId, companyId: actor.companyId, isActive: true } }) : null;
        if (line.taxCodeId && !taxCode) throw new CashExpenseError("TAX_CODE_INVALID", "Choose an active tax code in this company");
        const supplier = {
          supplierName: taxMode === "NONE" ? null : blankToNull(line.supplierName),
          supplierVatNumber: taxMode === "NONE" ? null : blankToNull(line.supplierVatNumber),
          supplierInvoiceNumber: taxMode === "NONE" ? null : blankToNull(line.supplierInvoiceNumber),
          supplierInvoiceDate: taxMode === "NONE" ? null : (line.supplierInvoiceDate ?? null),
        };
        if (taxMode !== "NONE" && Object.values(supplier).some((value) => value === null)) {
          throw new CashExpenseError("SUPPLIER_DETAILS_REQUIRED", "A line with VAT needs the supplier's name, VAT number, invoice number and invoice date");
        }
        const taxRate = taxCode?.rate ?? new Prisma.Decimal(0);
        const split = splitTax(line.amount, taxRate.toFixed(4), taxMode, currency);
        lines.push({
          expenseAccountId: expense.id,
          amount: new Prisma.Decimal(split.net),
          taxMode,
          taxCodeId: taxCode?.id ?? null,
          taxRate,
          taxAmount: new Prisma.Decimal(split.tax),
          costCenterId: center?.id ?? null,
          costCenterRef: center ? `${center.code} — ${center.name}` : blankToNull(line.costCenterRef),
          description: blankToNull(line.description),
          ...supplier,
        });
      }

      const tax = lines.reduce((sum, line) => sum.add(line.taxAmount), new Prisma.Decimal(0));
      const total = lines.reduce((sum, line) => sum.add(line.amount), tax);

      const period = await findOpenFiscalPeriod(tx, actor.companyId, input.expenseDate);
      if (!period) throw new CashExpenseError("NO_OPEN_PERIOD", "No open fiscal period covers the expense date");

      const journalLines: JournalLineInput[] = [
        ...lines.map((line) => ({
          accountId: line.expenseAccountId,
          debit: line.amount.toFixed(4),
          ...(line.costCenterId ? { costCenterId: line.costCenterId } : {}),
          description: line.description ?? "Cash expense",
        })),
        ...(tax.isZero() ? [] : [{ accountId: await this.accountMappings.resolve(tx, actor.companyId, "VAT_INPUT"), debit: tax.toFixed(4), description: "Input VAT" }]),
        { accountId: cash.id, credit: total.toFixed(4), description: "Cash expense" },
      ];

      const expenseId = newId();
      const posting = await this.engine.postEntry(
        {
          companyId: actor.companyId,
          fiscalPeriodId: period.id,
          entryDate: input.expenseDate,
          postingDate: input.expenseDate,
          currency,
          lines: journalLines,
          sourceModule: "payments",
          sourceDocumentType: "cash_expense",
          sourceDocumentId: expenseId,
          actorId: actor.id,
          correlationId,
          idempotencyKey,
        },
        tx,
      );

      const fiscalYear = await fiscalYearKeyFor(tx, actor.companyId, input.expenseDate);
      const number = await allocateDocumentNumber(tx, actor.companyId, "cash_expense_no", "CEX", fiscalYear);

      await tx.cashExpense.create({
        data: {
          id: expenseId,
          companyId: actor.companyId,
          number,
          expenseDate: input.expenseDate,
          amount: total,
          currency,
          cashAccountId: cash.id,
          expenseAccountId: lines.every((line) => line.expenseAccountId === lines[0]!.expenseAccountId)
            ? lines[0]!.expenseAccountId
            : null,
          description: blankToNull(input.description),
          reference: blankToNull(input.reference),
          journalEntryId: posting.journalEntryId,
          actorId: actor.id,
          correlationId,
        },
      });

      await tx.cashExpenseLine.createMany({
        data: lines.map((line) => ({
          id: newId(),
          cashExpenseId: expenseId,
          expenseAccountId: line.expenseAccountId,
          amount: line.amount,
          taxMode: line.taxMode,
          taxCodeId: line.taxCodeId,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          costCenterRef: line.costCenterRef,
          costCenterId: line.costCenterId,
          description: line.description,
          supplierName: line.supplierName,
          supplierVatNumber: line.supplierVatNumber,
          supplierInvoiceNumber: line.supplierInvoiceNumber,
          supplierInvoiceDate: line.supplierInvoiceDate,
        })),
      });

      return { id: expenseId, number, journalEntryId: posting.journalEntryId };
    });

    await this.audit.log({ actorId: actor.id, action: "cash_expense.posted", entityType: "CashExpense", entityId: result.id, after: { ...result }, correlationId });
    return result;
  }

  async get(id: string, companyId: string): Promise<CashExpenseDetail | null> {
    const row = await this.prisma.cashExpense.findFirst({
      where: { id, companyId },
      include: {
        cashAccount: { select: { code: true, name: true, nameAr: true } },
        _count: { select: { lines: true } },
        lines: {
          orderBy: { id: "asc" },
          include: { expenseAccount: { select: { code: true, name: true, nameAr: true } } },
        },
      },
    });
    if (!row) return null;
    return {
      ...toSummary(row),
      journalEntryId: row.journalEntryId,
      lines: row.lines.map((line) => ({
        id: line.id,
        expenseAccountId: line.expenseAccountId,
        expenseAccountCode: line.expenseAccount.code,
        expenseAccountName: line.expenseAccount.name,
        expenseAccountNameAr: line.expenseAccount.nameAr,
        amount: line.amount.toFixed(4),
        taxMode: line.taxMode as ExpenseTaxMode,
        taxRate: line.taxRate.toFixed(4),
        taxAmount: line.taxAmount.toFixed(4),
        total: line.amount.plus(line.taxAmount).toFixed(4),
        costCenterRef: line.costCenterRef,
        description: line.description,
        supplierName: line.supplierName,
        supplierVatNumber: line.supplierVatNumber,
        supplierInvoiceNumber: line.supplierInvoiceNumber,
        supplierInvoiceDate: line.supplierInvoiceDate ? dateOnly(line.supplierInvoiceDate) : null,
      })),
    };
  }

  // Only include bank fees for users who may also read payment vouchers.
  async vatLines(companyId: string, from: Date, to: Date, includePayments = false): Promise<CashExpenseVatReport> {
    const rows = await this.prisma.cashExpenseLine.findMany({
      where: { taxMode: { not: "NONE" }, cashExpense: { companyId, expenseDate: { gte: from, lte: to } } },
      include: { cashExpense: { select: { id: true, number: true, expenseDate: true } } },
      orderBy: [{ cashExpense: { expenseDate: "asc" } }, { id: "asc" }],
    });
    // The payment itself owns the VAT. Never join allocations or re-count journal lines.
    // Keep the original in its own period and subtract the reversal on its posting date.
    const fees = includePayments ? await this.prisma.payment.findMany({
      where: { companyId, paymentDate: { gte: from, lte: to }, direction: "PAYMENT", method: "BANK_TRANSFER", bankFeeTax: { gt: 0 } },
      select: { id: true, number: true, paymentDate: true, bankFee: true, bankFeeTax: true, bankFeeTaxRate: true, reversesPaymentId: true },
    }) : [];
    const documents = await this.prisma.attachment.findMany({
      where: { companyId, deletedAt: null, OR: [
        { ownerType: "CASH_EXPENSE", ownerId: { in: rows.map((r) => r.cashExpenseId) } },
        { ownerType: "PAYMENT", ownerId: { in: fees.map((r) => r.id) } },
      ] },
      select: { ownerType: true, ownerId: true },
    });
    const attached = new Set(documents.map((a) => a.ownerType + ":" + a.ownerId));
    const lines: CashExpenseVatLine[] = [
      ...rows.map((row) => ({
        id: row.id,
        cashExpenseId: row.cashExpense.id,
        paymentId: null,
        number: row.cashExpense.number,
        expenseDate: dateOnly(row.cashExpense.expenseDate),
        supplierName: row.supplierName,
        supplierVatNumber: row.supplierVatNumber,
        supplierInvoiceNumber: row.supplierInvoiceNumber,
        supplierInvoiceDate: row.supplierInvoiceDate ? dateOnly(row.supplierInvoiceDate) : null,
        taxRate: row.taxRate.toFixed(4),
        net: row.amount.toFixed(4),
        tax: row.taxAmount.toFixed(4),
        hasAttachment: attached.has("CASH_EXPENSE:" + row.cashExpenseId),
      })),
      ...fees.map((fee) => ({
        id: fee.id,
        cashExpenseId: null,
        paymentId: fee.id,
        number: fee.number,
        expenseDate: dateOnly(fee.paymentDate),
        // The payee is not the bank and its invoice is not evidence of the fee.
        supplierName: null,
        supplierVatNumber: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        taxRate: fee.bankFeeTaxRate?.toFixed(4) ?? null,
        net: (fee.reversesPaymentId ? fee.bankFee.negated() : fee.bankFee).toFixed(4),
        tax: (fee.reversesPaymentId ? fee.bankFeeTax.negated() : fee.bankFeeTax).toFixed(4),
        hasAttachment: attached.has("PAYMENT:" + fee.id),
      })),
    ];
    lines.sort((a, b) => a.expenseDate.localeCompare(b.expenseDate) || a.number.localeCompare(b.number) || a.id.localeCompare(b.id));
    const zero = new Prisma.Decimal(0);
    return {
      lines,
      totalNet: lines.reduce((sum, r) => sum.add(r.net), zero).toFixed(4),
      totalTax: lines.reduce((sum, r) => sum.add(r.tax), zero).toFixed(4),
    };
  }

  async list(companyId: string, query: CashExpenseListQuery): Promise<CashExpenseListPage> {
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? "50", 10) || 50, 1), 100);
    const rows = await this.prisma.cashExpense.findMany({
      where: { companyId },
      include: { cashAccount: { select: { code: true, name: true, nameAr: true } }, _count: { select: { lines: true } } },
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { data: page.map(toSummary), pageInfo: { hasMore, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null } };
  }
}
