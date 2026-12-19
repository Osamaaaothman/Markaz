import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAccountingEngine, IAuditLogger, TransactionClient } from "../contracts.js";
import { companyCurrency } from "../accounting/company-currency.util.js";
import { findOpenFiscalPeriod } from "../accounting/fiscal-period.util.js";
import { lockControlConfiguration } from "../accounting/control-accounts.js";
import { paymentCashAccounts } from "../payments/payment-accounts.js";
import {
  parseCamt053,
  parseCsvRows,
  parseMt940,
  parseOfx,
  type CsvColumnMapping,
  type ParsedStatement,
  type ParsedStatementLine,
  type StatementFormat,
} from "./statement-parsers.js";

export class BankReconciliationError extends Error {
  constructor(
    readonly code:
      | "ACCOUNT_NOT_FOUND"
      | "ACCOUNT_INVALID"
      | "LINE_NOT_FOUND"
      | "LEDGER_LINE_INVALID"
      | "ALREADY_MATCHED"
      | "AMOUNT_MISMATCH"
      | "COUNTER_ACCOUNT_INVALID"
      | "COUNTER_ACCOUNT_CONTROL"
      | "RULE_NOT_FOUND"
      | "NO_OPEN_PERIOD",
    message: string,
  ) {
    super(message);
    this.name = "BankReconciliationError";
  }
}

export interface BankActor {
  readonly id: string;
  readonly companyId: string;
}

export interface ImportStatementInput {
  readonly accountId: string;
  readonly fileName: string;
  readonly format: StatementFormat;
  // CSV/XLSX: rows already split by the browser; other formats: the raw file text.
  readonly rows?: readonly Readonly<Record<string, string>>[] | undefined;
  readonly mapping?: CsvColumnMapping | undefined;
  readonly content?: string | undefined;
  readonly openingBalance?: string | undefined;
  readonly closingBalance?: string | undefined;
}

export interface LedgerLineView {
  readonly id: string;
  readonly date: string;
  readonly amount: string;
  readonly number: string;
  readonly sourceDocumentType: string;
  readonly sourceDocumentId: string;
  readonly description: string | null;
  readonly reference: string | null;
}

export interface StatementLineView {
  readonly id: string;
  readonly date: string;
  readonly amount: string;
  readonly description: string;
  readonly reference: string | null;
  readonly matches: readonly LedgerLineView[];
  readonly suggestedRule: { readonly id: string; readonly counterAccountId: string; readonly contains: string } | null;
}

export interface BankReconciliationReport {
  readonly asOf: string;
  readonly currency: string;
  readonly bookBalance: string;
  readonly statementBalance: string | null;
  readonly outstandingDeposits: string;
  readonly outstandingPayments: string;
  readonly unmatchedStatementTotal: string;
  readonly unmatchedStatementCount: number;
  // statementBalance + outstanding deposits - outstanding payments - bookBalance; zero when reconciled.
  readonly difference: string | null;
  readonly outstanding: readonly LedgerLineView[];
  readonly outstandingTruncated: boolean;
}

const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);
const AUTO_MATCH_WINDOW_DAYS = 7;
const OUTSTANDING_LIMIT = 500;

export function parseStatement(input: ImportStatementInput): ParsedStatement {
  if (input.format === "CSV") return parseCsvRows(input.rows ?? [], input.mapping ?? { date: "", dateOrder: "DMY", description: "" });
  const content = input.content ?? "";
  if (input.format === "OFX") return parseOfx(content);
  if (input.format === "MT940") return parseMt940(content);
  return parseCamt053(content);
}

// Identical rows in one file are real (two equal fees on one day), so the occurrence number is
// part of the identity; the same file or an overlapping one produces the same hashes again.
export function lineHashes(lines: readonly ParsedStatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const identity = JSON.stringify([line.date, line.amount, line.reference ?? "", line.description.replace(/\s+/g, " ").trim()]);
    const occurrence = (seen.get(identity) ?? 0) + 1;
    seen.set(identity, occurrence);
    return createHash("sha256").update(`${identity}#${occurrence}`).digest("hex");
  });
}

const ledgerSelect = {
  id: true,
  debit: true,
  credit: true,
  description: true,
  journalEntry: { select: { number: true, postingDate: true, sourceDocumentType: true, sourceDocumentId: true } },
} satisfies Prisma.JournalEntryLineSelect;
type LedgerRow = Prisma.JournalEntryLineGetPayload<{ select: typeof ledgerSelect }>;

const signedAmount = (row: { debit: Prisma.Decimal; credit: Prisma.Decimal }): Prisma.Decimal => row.debit.minus(row.credit);

export class BankReconciliationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly engine: IAccountingEngine,
    private readonly audit: IAuditLogger,
  ) {}

  private async bankAccount(db: TransactionClient | PrismaClient, companyId: string, accountId: string): Promise<{ id: string; code: string }> {
    const account = await db.account.findFirst({ where: { id: accountId, companyId } });
    if (!account) throw new BankReconciliationError("ACCOUNT_NOT_FOUND", "The bank account was not found");
    // Use the same bank hierarchy as payment vouchers, including nested folders.
    if (!account.isPostable || !account.isActive || account.type !== "ASSET" || account.controlSource || account.partyId ||
        !(await paymentCashAccounts(db, companyId, "BANK_TRANSFER")).some((bank) => bank.id === accountId)) {
      throw new BankReconciliationError("ACCOUNT_INVALID", "Choose an active postable bank account");
    }
    return account;
  }

  // Serialises every matching operation on one bank account, so two users cannot match or post the
  // same statement line at once. An advisory lock needs no table privilege (posted rows are insert-only).
  private async lockAccount(tx: TransactionClient, accountId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bank:${accountId}`}))`;
  }

  // Journal lines that can still be matched: this account, company currency, not matched yet.
  private async openLedgerWhere(companyId: string, accountId: string, extra: Prisma.JournalEntryWhereInput = {}): Promise<Prisma.JournalEntryLineWhereInput> {
    const currency = await companyCurrency(this.prisma, companyId);
    return { accountId, bankMatch: { is: null }, journalEntry: { companyId, currency, ...extra } };
  }

  private async paymentReferences(companyId: string, rows: readonly LedgerRow[]): Promise<Map<string, string>> {
    if (!rows.length) return new Map();
    const found = await this.prisma.payment.findMany({
      where: { companyId, id: { in: rows.map((r) => r.journalEntry.sourceDocumentId) } },
      select: { id: true, number: true, reference: true },
      take: rows.length,
    });
    return new Map(found.map((p) => [p.id, [p.number, p.reference].filter(Boolean).join(" ")]));
  }

  private async views(companyId: string, rows: readonly LedgerRow[]): Promise<LedgerLineView[]> {
    const references = await this.paymentReferences(companyId, rows);
    return rows.map((row) => ({
      id: row.id,
      date: dateOnly(row.journalEntry.postingDate),
      amount: signedAmount(row).toFixed(4),
      number: row.journalEntry.number,
      sourceDocumentType: row.journalEntry.sourceDocumentType,
      sourceDocumentId: row.journalEntry.sourceDocumentId,
      description: row.description,
      reference: references.get(row.journalEntry.sourceDocumentId) ?? null,
    }));
  }

  async importMapping(companyId: string, accountId: string): Promise<CsvColumnMapping | null> {
    const row = await this.prisma.bankImportMapping.findFirst({ where: { companyId, accountId } });
    return row ? (row.mapping as unknown as CsvColumnMapping) : null;
  }

  async importStatement(input: ImportStatementInput, actor: BankActor, correlationId: string): Promise<{ statementId: string | null; imported: number; skipped: number }> {
    const parsed = parseStatement(input);
    const hashes = lineHashes(parsed.lines);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.bankAccount(tx, actor.companyId, input.accountId);
      await this.lockAccount(tx, input.accountId);
      if (input.format === "CSV" && input.mapping) {
        const mapping = JSON.parse(JSON.stringify(input.mapping)) as Prisma.InputJsonValue;
        await tx.bankImportMapping.upsert({
          where: { accountId: input.accountId },
          create: { accountId: input.accountId, companyId: actor.companyId, mapping },
          update: { mapping },
        });
      }
      const existing = new Set(
        (await tx.bankStatementLine.findMany({ where: { accountId: input.accountId, lineHash: { in: hashes } }, select: { lineHash: true }, take: hashes.length })).map((r) => r.lineHash),
      );
      const fresh = parsed.lines.map((line, i) => ({ line, hash: hashes[i]! })).filter((r) => !existing.has(r.hash));
      if (!fresh.length) return { statementId: null, imported: 0, skipped: parsed.lines.length };
      const statementId = newId();
      const dates = parsed.lines.map((l) => l.date).sort();
      await tx.bankStatement.create({
        data: {
          id: statementId,
          companyId: actor.companyId,
          accountId: input.accountId,
          fileName: input.fileName.slice(0, 200),
          format: input.format,
          statementDate: new Date(dates[dates.length - 1]!),
          openingBalance: input.openingBalance ?? parsed.openingBalance,
          closingBalance: input.closingBalance ?? parsed.closingBalance,
          importedBy: actor.id,
        },
      });
      await tx.bankStatementLine.createMany({
        data: fresh.map(({ line, hash }) => ({
          id: newId(),
          companyId: actor.companyId,
          statementId,
          accountId: input.accountId,
          lineDate: new Date(line.date),
          amount: line.amount,
          description: line.description,
          reference: line.reference,
          lineHash: hash,
        })),
      });
      return { statementId, imported: fresh.length, skipped: parsed.lines.length - fresh.length };
    });
    if (result.statementId) {
      await this.audit.log({ actorId: actor.id, action: "bank_statement.imported", entityType: "BankStatement", entityId: result.statementId, after: { ...result, fileName: input.fileName }, correlationId });
    }
    return result;
  }

  async listLines(
    companyId: string,
    accountId: string,
    status: "UNMATCHED" | "MATCHED" | "ALL",
    cursor?: string,
    limit = 100,
  ): Promise<{ data: StatementLineView[]; pageInfo: { hasMore: boolean; nextCursor: string | null } }> {
    const rows = await this.prisma.bankStatementLine.findMany({
      where: { companyId, accountId, ...(status === "UNMATCHED" ? { matches: { none: {} } } : status === "MATCHED" ? { matches: { some: {} } } : {}) },
      include: { matches: { select: { journalEntryLine: { select: ledgerSelect } } } },
      orderBy: [{ lineDate: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const rules = await this.prisma.bankRule.findMany({ where: { companyId, isActive: true }, orderBy: { createdAt: "asc" }, take: 200 });
    const ledger = await this.views(companyId, page.flatMap((r) => r.matches.map((m) => m.journalEntryLine)));
    const byId = new Map(ledger.map((l) => [l.id, l]));
    return {
      data: page.map((row) => {
        const rule = row.matches.length ? undefined : matchingRule(rules, row);
        return {
          id: row.id,
          date: dateOnly(row.lineDate),
          amount: row.amount.toFixed(4),
          description: row.description,
          reference: row.reference,
          matches: row.matches.map((m) => byId.get(m.journalEntryLine.id)!),
          suggestedRule: rule ? { id: rule.id, counterAccountId: rule.counterAccountId, contains: rule.contains } : null,
        };
      }),
      pageInfo: { hasMore, nextCursor: hasMore ? page[page.length - 1]!.id : null },
    };
  }

  private async statementLine(db: TransactionClient | PrismaClient, companyId: string, lineId: string) {
    const line = await db.bankStatementLine.findFirst({ where: { id: lineId, companyId }, include: { matches: true } });
    if (!line) throw new BankReconciliationError("LINE_NOT_FOUND", "The statement line was not found");
    return line;
  }

  // Unmatched ledger lines near this statement line: exact amounts first, then closest date.
  async candidates(companyId: string, lineId: string): Promise<LedgerLineView[]> {
    const line = await this.statementLine(this.prisma, companyId, lineId);
    const where = await this.openLedgerWhere(companyId, line.accountId, { postingDate: { gte: addDays(line.lineDate, -45), lte: addDays(line.lineDate, 45) } });
    const rows = await this.prisma.journalEntryLine.findMany({
      where: { ...where, ...(line.amount.isPositive() ? { debit: { gt: 0 } } : { credit: { gt: 0 } }) },
      select: ledgerSelect,
      take: 200,
    });
    const distance = (row: LedgerRow): number => Math.abs(row.journalEntry.postingDate.getTime() - line.lineDate.getTime());
    rows.sort((a, b) => Number(signedAmount(b).equals(line.amount)) - Number(signedAmount(a).equals(line.amount)) || distance(a) - distance(b));
    return this.views(companyId, rows.slice(0, 50));
  }

  // Matches only when one candidate is clearly best: same amount within the window, and either the
  // only one or the only one whose reference appears on the statement line.
  async autoMatch(accountId: string, actor: BankActor, correlationId: string): Promise<{ matched: number }> {
    await this.bankAccount(this.prisma, actor.companyId, accountId);
    const lines = await this.prisma.bankStatementLine.findMany({
      where: { companyId: actor.companyId, accountId, matches: { none: {} } },
      orderBy: [{ lineDate: "asc" }, { id: "asc" }],
      take: 2000,
    });
    if (!lines.length) return { matched: 0 };
    const where = await this.openLedgerWhere(actor.companyId, accountId, {
      postingDate: { gte: addDays(lines[0]!.lineDate, -AUTO_MATCH_WINDOW_DAYS), lte: addDays(lines[lines.length - 1]!.lineDate, AUTO_MATCH_WINDOW_DAYS) },
    });
    const open = await this.views(actor.companyId, await this.prisma.journalEntryLine.findMany({ where, select: ledgerSelect, take: 5000 }));
    const used = new Set<string>();
    const pairs: { statementLineId: string; journalEntryLineId: string }[] = [];
    for (const line of lines) {
      const text = `${line.description} ${line.reference ?? ""}`.toLowerCase();
      const same = open.filter(
        (c) => !used.has(c.id) && line.amount.equals(c.amount) && Math.abs(new Date(c.date).getTime() - line.lineDate.getTime()) <= AUTO_MATCH_WINDOW_DAYS * 86_400_000,
      );
      const referenced = same.filter((c) => [c.number, ...(c.reference?.split(" ") ?? [])].some((ref) => ref.length >= 4 && text.includes(ref.toLowerCase())));
      const chosen = referenced.length === 1 ? referenced[0] : same.length === 1 ? same[0] : undefined;
      if (!chosen) continue;
      used.add(chosen.id);
      pairs.push({ statementLineId: line.id, journalEntryLineId: chosen.id });
    }
    if (!pairs.length) return { matched: 0 };
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId);
      const taken = new Set(
        (await tx.bankMatch.findMany({ where: { companyId: actor.companyId, accountId, statementLineId: { in: pairs.map((p) => p.statementLineId) } }, select: { statementLineId: true }, take: pairs.length })).map((m) => m.statementLineId),
      );
      const result = await tx.bankMatch.createMany({
        data: pairs.filter((p) => !taken.has(p.statementLineId)).map((p) => ({ id: newId(), companyId: actor.companyId, accountId, createdBy: actor.id, ...p })),
        skipDuplicates: true,
      });
      return result.count;
    });
    await this.audit.log({ actorId: actor.id, action: "bank_reconciliation.auto_matched", entityType: "Account", entityId: accountId, after: { matched: created }, correlationId });
    return { matched: created };
  }

  private async ledgerLines(tx: TransactionClient, companyId: string, accountId: string, ids: readonly string[]) {
    const currency = await companyCurrency(tx, companyId);
    const rows = await tx.journalEntryLine.findMany({
      where: { id: { in: [...ids] }, accountId, journalEntry: { companyId, currency } },
      include: { bankMatch: true },
    });
    if (rows.length !== new Set(ids).size || !rows.length) throw new BankReconciliationError("LEDGER_LINE_INVALID", "A chosen entry does not belong to this bank account");
    if (rows.some((r) => r.bankMatch)) throw new BankReconciliationError("ALREADY_MATCHED", "A chosen entry is already reconciled");
    return rows;
  }

  async match(lineId: string, journalEntryLineIds: readonly string[], actor: BankActor, correlationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const line = await this.statementLine(tx, actor.companyId, lineId);
      await this.lockAccount(tx, line.accountId);
      if ((await this.statementLine(tx, actor.companyId, lineId)).matches.length) throw new BankReconciliationError("ALREADY_MATCHED", "This statement line is already matched");
      const rows = await this.ledgerLines(tx, actor.companyId, line.accountId, journalEntryLineIds);
      const total = rows.reduce((sum, row) => sum.add(signedAmount(row)), new Prisma.Decimal(0));
      if (!total.equals(line.amount)) throw new BankReconciliationError("AMOUNT_MISMATCH", "The chosen entries do not add up to the statement amount");
      await tx.bankMatch.createMany({
        data: rows.map((row) => ({ id: newId(), companyId: actor.companyId, accountId: line.accountId, statementLineId: line.id, journalEntryLineId: row.id, createdBy: actor.id })),
      });
    });
    await this.audit.log({ actorId: actor.id, action: "bank_reconciliation.matched", entityType: "BankStatementLine", entityId: lineId, after: { journalEntryLineIds: [...journalEntryLineIds] }, correlationId });
  }

  async unmatch(lineId: string, actor: BankActor, correlationId: string): Promise<void> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const line = await this.statementLine(tx, actor.companyId, lineId);
      await this.lockAccount(tx, line.accountId);
      await tx.bankMatch.deleteMany({ where: { companyId: actor.companyId, statementLineId: lineId } });
      return line.matches.map((m) => m.journalEntryLineId);
    });
    await this.audit.log({ actorId: actor.id, action: "bank_reconciliation.unmatched", entityType: "BankStatementLine", entityId: lineId, before: { journalEntryLineIds: removed }, correlationId });
  }

  // Marks ledger lines (opening balances, old cheques already cleared) as reconciled with no statement line.
  async setCleared(accountId: string, journalEntryLineIds: readonly string[], cleared: boolean, actor: BankActor, correlationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.bankAccount(tx, actor.companyId, accountId);
      await this.lockAccount(tx, accountId);
      if (cleared) {
        const rows = await this.ledgerLines(tx, actor.companyId, accountId, journalEntryLineIds);
        await tx.bankMatch.createMany({ data: rows.map((row) => ({ id: newId(), companyId: actor.companyId, accountId, journalEntryLineId: row.id, createdBy: actor.id })) });
      } else {
        await tx.bankMatch.deleteMany({ where: { companyId: actor.companyId, accountId, statementLineId: null, journalEntryLineId: { in: [...journalEntryLineIds] } } });
      }
    });
    await this.audit.log({ actorId: actor.id, action: cleared ? "bank_reconciliation.cleared" : "bank_reconciliation.uncleared", entityType: "Account", entityId: accountId, after: { journalEntryLineIds: [...journalEntryLineIds] }, correlationId });
  }

  // Receivable, payable and party accounts need a receipt or payment voucher so the sub-ledger
  // stays right. REVIEW: accountant to confirm this list of refused counter accounts.
  private async assertCounterAccount(db: TransactionClient | PrismaClient, companyId: string, counterAccountId: string, bankAccountId?: string): Promise<void> {
    const account = await db.account.findFirst({ where: { id: counterAccountId, companyId } });
    if (!account || !account.isPostable || !account.isActive || account.id === bankAccountId) {
      throw new BankReconciliationError("COUNTER_ACCOUNT_INVALID", "Choose an active postable account other than the bank account");
    }
    const control = await db.accountMapping.findFirst({
      where: { companyId, accountId: counterAccountId, key: { in: ["ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "VAT_INPUT", "VAT_OUTPUT", "INVENTORY", "GRNI"] } },
    });
    if (control || account.controlSource || account.partyId) throw new BankReconciliationError("COUNTER_ACCOUNT_CONTROL", "Use the owning subledger for this account");
  }

  // Money out: Dr counter / Cr bank. Money in: Dr bank / Cr counter. No VAT split: a taxed bank
  // charge belongs on a cash expense, which carries the tax code.
  async createEntry(
    lineId: string,
    input: { readonly counterAccountId: string; readonly description?: string | undefined },
    actor: BankActor,
    correlationId: string,
    idempotencyKey: string,
  ): Promise<{ journalEntryId: string; number: string }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const found = await this.statementLine(tx, actor.companyId, lineId);
      await this.lockAccount(tx, found.accountId);
      const replay = await tx.journalEntry.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey } } });
      if (replay) {
        if (replay.sourceDocumentType !== "bank_adjustment" || replay.sourceDocumentId !== lineId) {
          throw new BankReconciliationError("LEDGER_LINE_INVALID", "The submission belongs to a different document");
        }
        return { journalEntryId: replay.id, number: replay.number, posted: false };
      }
      const line = await this.statementLine(tx, actor.companyId, lineId);
      if (line.matches.length) throw new BankReconciliationError("ALREADY_MATCHED", "This statement line is already matched");
      // A bank mapping or subledger assignment may have changed since the import.
      await lockControlConfiguration(tx, actor.companyId);
      await this.bankAccount(tx, actor.companyId, line.accountId);
      await this.assertCounterAccount(tx, actor.companyId, input.counterAccountId, line.accountId);
      const period = await findOpenFiscalPeriod(tx, actor.companyId, line.lineDate);
      if (!period) throw new BankReconciliationError("NO_OPEN_PERIOD", "No open fiscal period covers the statement date");
      const amount = line.amount.abs().toFixed(4);
      const description = input.description?.trim() || line.description;
      const moneyIn = line.amount.isPositive();
      const posting = await this.engine.postEntry(
        {
          companyId: actor.companyId,
          fiscalPeriodId: period.id,
          entryDate: line.lineDate,
          postingDate: line.lineDate,
          currency: await companyCurrency(tx, actor.companyId),
          lines: [
            { accountId: moneyIn ? line.accountId : input.counterAccountId, debit: amount, description },
            { accountId: moneyIn ? input.counterAccountId : line.accountId, credit: amount, description },
          ],
          sourceModule: "banking",
          sourceDocumentType: "bank_adjustment",
          sourceDocumentId: line.id,
          actorId: actor.id,
          correlationId,
          idempotencyKey,
        },
        tx,
      );
      const bankLine = await tx.journalEntryLine.findFirstOrThrow({ where: { journalEntryId: posting.journalEntryId, accountId: line.accountId } });
      await tx.bankMatch.create({ data: { id: newId(), companyId: actor.companyId, accountId: line.accountId, statementLineId: line.id, journalEntryLineId: bankLine.id, createdBy: actor.id } });
      return { ...posting, posted: true };
    });
    if (result.posted) {
      await this.audit.log({ actorId: actor.id, action: "bank_adjustment.posted", entityType: "BankStatementLine", entityId: lineId, after: { journalEntryId: result.journalEntryId, number: result.number }, correlationId });
    }
    return { journalEntryId: result.journalEntryId, number: result.number };
  }

  async listRules(companyId: string) {
    return this.prisma.bankRule.findMany({
      where: { companyId },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { id: true, contains: true, direction: true, counterAccountId: true, isActive: true, counterAccount: { select: { code: true, name: true, nameAr: true } } },
    });
  }

  async createRule(input: { contains: string; direction: "IN" | "OUT"; counterAccountId: string }, actor: BankActor, correlationId: string): Promise<{ id: string }> {
    await this.assertCounterAccount(this.prisma, actor.companyId, input.counterAccountId);
    const id = newId();
    await this.prisma.bankRule.create({ data: { id, companyId: actor.companyId, contains: input.contains.trim(), direction: input.direction, counterAccountId: input.counterAccountId } });
    await this.audit.log({ actorId: actor.id, action: "bank_rule.created", entityType: "BankRule", entityId: id, after: { ...input }, correlationId });
    return { id };
  }

  async deleteRule(id: string, actor: BankActor, correlationId: string): Promise<void> {
    const rule = await this.prisma.bankRule.findFirst({ where: { id, companyId: actor.companyId } });
    if (!rule) throw new BankReconciliationError("RULE_NOT_FOUND", "The rule was not found");
    await this.prisma.bankRule.delete({ where: { id } });
    await this.audit.log({ actorId: actor.id, action: "bank_rule.deleted", entityType: "BankRule", entityId: id, before: { contains: rule.contains, counterAccountId: rule.counterAccountId }, correlationId });
  }

  async report(companyId: string, accountId: string, asOf: Date): Promise<BankReconciliationReport> {
    await this.bankAccount(this.prisma, companyId, accountId);
    const currency = await companyCurrency(this.prisma, companyId);
    const entry = { companyId, currency, postingDate: { lte: asOf } };
    // Outstanding on `asOf`: not cleared, or cleared only by a statement line dated after it.
    const where: Prisma.JournalEntryLineWhereInput = {
      accountId,
      journalEntry: entry,
      OR: [{ bankMatch: { is: null } }, { bankMatch: { is: { statementLine: { is: { lineDate: { gt: asOf } } } } } }],
    };
    const [book, deposits, payments, outstanding, unmatched, statement] = await Promise.all([
      this.prisma.journalEntryLine.aggregate({ where: { accountId, journalEntry: entry }, _sum: { debit: true, credit: true } }),
      this.prisma.journalEntryLine.aggregate({ where, _sum: { debit: true } }),
      this.prisma.journalEntryLine.aggregate({ where, _sum: { credit: true } }),
      this.prisma.journalEntryLine.findMany({ where, select: ledgerSelect, orderBy: [{ journalEntry: { postingDate: "asc" } }, { id: "asc" }], take: OUTSTANDING_LIMIT + 1 }),
      this.prisma.bankStatementLine.aggregate({ where: { companyId, accountId, lineDate: { lte: asOf }, matches: { none: {} } }, _sum: { amount: true }, _count: true }),
      this.prisma.bankStatement.findFirst({ where: { companyId, accountId, statementDate: { lte: asOf }, closingBalance: { not: null } }, orderBy: [{ statementDate: "desc" }, { createdAt: "desc" }] }),
    ]);
    const zero = new Prisma.Decimal(0);
    const bookBalance = (book._sum.debit ?? zero).minus(book._sum.credit ?? zero);
    const outstandingDeposits = deposits._sum.debit ?? zero;
    const outstandingPayments = payments._sum.credit ?? zero;
    const statementBalance = statement?.closingBalance ?? null;
    return {
      asOf: dateOnly(asOf),
      currency,
      bookBalance: bookBalance.toFixed(4),
      statementBalance: statementBalance?.toFixed(4) ?? null,
      outstandingDeposits: outstandingDeposits.toFixed(4),
      outstandingPayments: outstandingPayments.toFixed(4),
      unmatchedStatementTotal: (unmatched._sum.amount ?? zero).toFixed(4),
      unmatchedStatementCount: unmatched._count,
      difference: statementBalance ? statementBalance.add(outstandingDeposits).minus(outstandingPayments).minus(bookBalance).toFixed(4) : null,
      outstanding: await this.views(companyId, outstanding.slice(0, OUTSTANDING_LIMIT)),
      outstandingTruncated: outstanding.length > OUTSTANDING_LIMIT,
    };
  }
}

function matchingRule<R extends { contains: string; direction: string }>(rules: readonly R[], line: { amount: Prisma.Decimal; description: string; reference: string | null }): R | undefined {
  const text = `${line.description} ${line.reference ?? ""}`.toLocaleLowerCase();
  const direction = line.amount.isPositive() ? "IN" : "OUT";
  return rules.find((rule) => rule.direction === direction && text.includes(rule.contains.toLocaleLowerCase()));
}
