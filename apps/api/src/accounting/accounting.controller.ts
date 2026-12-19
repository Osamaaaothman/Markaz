import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { IAccountingEngine, IAuditLogger, IPermissionService, PostingResult } from "@erp/core";
import { AUDIT_LOGGER, PERMISSION_SERVICE } from "../identity/identity.tokens.js";
import {
  AccountBalancesService,
  BalanceSheetService,
  CashFlowService,
  CHART_ENTRY_SELECT,
  ChartOfAccountsError,
  ChartOfAccountsService,
  ControlAccountError,
  IncomeStatementService,
  listManualControlEntries,
  type ManualControlEntry,
  TrialBalanceService,
  type AccountBalance,
  type AccountUsageResult,
  type BalanceSheetResult,
  type CashFlowResult,
  type IncomeStatementResult,
  type PeriodTrialBalanceResult,
  type TrialBalanceResult,
} from "@erp/core";
import { Money } from "@erp/shared";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { IdempotencyKey } from "../common/idempotency-key.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { AccountingExportService, type ExportedFile } from "./accounting-export.service.js";
import { JournalExportService } from "./journal-export.service.js";
import { ACCOUNTING_ENGINE } from "./accounting.tokens.js";
import { PostJournalEntryDto } from "./dto/post-journal-entry.dto.js";
import { ReverseJournalEntryDto } from "./dto/reverse-journal-entry.dto.js";
import { IncomeStatementQueryDto } from "./dto/income-statement-query.dto.js";
import { ExportQueryDto } from "./dto/export-query.dto.js";
import { PeriodTrialBalanceQueryDto, TrialBalanceExportQueryDto } from "./dto/trial-balance-query.dto.js";
import { defaultTrialBalancePeriod } from "./trial-balance-period.js";
import { IncomeStatementExportQueryDto } from "./dto/income-statement-export-query.dto.js";
import { JournalEntriesQueryDto } from "./dto/journal-entries-query.dto.js";
import { ledgerNumbersByEntryId } from "./ledger-number.js";
import { CreateAccountDto } from "./dto/create-account.dto.js";
import { UpdateAccountDto } from "./dto/update-account.dto.js";
import { MoveAccountDto } from "./dto/move-account.dto.js";
import { SetAccountActiveDto } from "./dto/set-account-active.dto.js";
import type {
  AccountSummary,
  ChartOfAccountEntry,
  FiscalPeriodSummary,
  JournalEntryDetail,
  JournalEntryListPage,
} from "./accounting-reads.types.js";

@Controller("v1")
export class AccountingController {
  constructor(
    @Inject(ACCOUNTING_ENGINE) private readonly engine: IAccountingEngine,
    private readonly accountBalancesService: AccountBalancesService,
    private readonly trialBalanceService: TrialBalanceService,
    private readonly balanceSheetService: BalanceSheetService,
    private readonly incomeStatementService: IncomeStatementService,
    private readonly cashFlowService: CashFlowService,
    private readonly exportService: AccountingExportService,
    private readonly journalExport: JournalExportService,
    private readonly prisma: PrismaService,
    private readonly chartOfAccounts: ChartOfAccountsService,
    @Inject(PERMISSION_SERVICE) private readonly permissions: IPermissionService,
    @Inject(AUDIT_LOGGER) private readonly audit: IAuditLogger,
  ) {}

  // Manual lines already sitting on control accounts, for the accountant to review. Nothing is changed.
  @Get("control-accounts/manual-entries")
  @RequirePermission("journal_entry", "read")
  manualControlEntries(@CurrentUser() actor: CurrentUserPayload): Promise<ManualControlEntry[]> {
    return listManualControlEntries(this.prisma, actor.companyId);
  }

  // docs/07-API-RULES.md §6: every list endpoint paginates — these are small,
  // bounded reference lists (chart of accounts, fiscal periods for one company),
  // so a plain full read is the documented exception, not cursor pagination.
  @Get("accounts")
  @RequirePermission("account", "read")
  async listAccounts(@CurrentUser() actor: CurrentUserPayload): Promise<AccountSummary[]> {
    const accounts = await this.prisma.account.findMany({
      where: { companyId: actor.companyId, isPostable: true, isActive: true },
      select: { id: true, code: true, name: true, nameAr: true, type: true, normalBalance: true, controlSource: true },
      orderBy: { code: "asc" },
    });
    return accounts;
  }

  // Same underlying table and permission as `accounts` above, but the full tree
  // (including non-postable group accounts) instead of postable leaves only —
  // this one is for the chart of accounts screen, not the journal entry picker.
  @Get("chart-of-accounts")
  @RequirePermission("account", "read")
  async listChartOfAccounts(
    @CurrentUser() actor: CurrentUserPayload,
    @Query("includeInactive") includeInactive?: string,
  ): Promise<ChartOfAccountEntry[]> {
    // Pickers want active accounts only; the chart screen and the report labels also need the stopped ones.
    const accounts = await this.prisma.account.findMany({
      where: { companyId: actor.companyId, ...(includeInactive === "true" ? {} : { isActive: true }) },
      select: CHART_ENTRY_SELECT,
      orderBy: { code: "asc" },
    });
    return accounts;
  }

  // Posted debit/credit per account with every parent rolled up as the sum of its children.
  // Needs trial_balance:read, not account:read: these are ledger totals, and a user who may
  // only see the chart's structure must not be able to read balances from it.
  @Get("chart-of-accounts/balances")
  @RequirePermission("trial_balance", "read")
  listAccountBalances(@CurrentUser() actor: CurrentUserPayload): Promise<AccountBalance[]> {
    return this.accountBalancesService.compute(actor.companyId);
  }

  @Post("accounts")
  @RequirePermission("account", "create")
  createAccount(
    @Body() dto: CreateAccountDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ChartOfAccountEntry> {
    return this.mapChartErrors(this.chartOfAccounts.create(dto, actor, correlationId));
  }

  // Only names, the linked party and the colour can change here — never the code, type, parent
  // or postable flag (see ChartOfAccountsService).
  @Patch("accounts/:id")
  @RequirePermission("account", "update")
  updateAccount(
    @Param("id") id: string,
    @Body() dto: UpdateAccountDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ChartOfAccountEntry> {
    return this.mapChartErrors(this.chartOfAccounts.update(id, { ...dto, isContra: dto.isContra ?? undefined }, actor, correlationId));
  }

  // Moves an account, with everything under it, to another group of the same type (or to the top level).
  @Patch("accounts/:id/parent")
  @RequirePermission("account", "update")
  moveAccount(
    @Param("id") id: string,
    @Body() dto: MoveAccountDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ChartOfAccountEntry> {
    return this.mapChartErrors(this.chartOfAccounts.move(id, dto.parentId ?? null, actor, correlationId));
  }

  // Turns an account nothing has used yet into a folder that can hold other accounts.
  @Post("accounts/:id/make-group")
  @RequirePermission("account", "update")
  makeAccountGroup(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ChartOfAccountEntry> {
    return this.mapChartErrors(this.chartOfAccounts.makeGroup(id, actor, correlationId));
  }

  // What points at an account, so the screen can say why it cannot be deleted.
  @Get("accounts/:id/usage")
  @RequirePermission("account", "read")
  accountUsage(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<AccountUsageResult> {
    return this.mapChartErrors(this.chartOfAccounts.usage(id, actor));
  }

  // Deletes an account nothing uses; a used one answers 409 with the counts.
  @Delete("accounts/:id")
  @HttpCode(204)
  @RequirePermission("account", "delete")
  async deleteAccount(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.mapChartErrors(this.chartOfAccounts.delete(id, actor, correlationId));
  }

  // Stops or restarts an account (its history stays; it just takes no new postings).
  @Patch("accounts/:id/active")
  @RequirePermission("account", "update")
  setAccountActive(
    @Param("id") id: string,
    @Body() dto: SetAccountActiveDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ChartOfAccountEntry> {
    return this.mapChartErrors(this.chartOfAccounts.setActive(id, dto.isActive, dto.acknowledgeBalance ?? false, actor, correlationId));
  }

  // The core service throws typed business-rule errors; without this they would surface as 500.
  private async mapChartErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof ChartOfAccountsError)) throw error;
      switch (error.code) {
        case "DUPLICATE_CODE":
          throw new ConflictException(error.message);
        case "ACCOUNT_IN_USE":
        case "ACCOUNT_HAS_POSTINGS":
        case "ACCOUNT_MAPPED":
        case "HAS_ACTIVE_CHILDREN":
        case "BALANCE_NOT_ZERO":
        case "PARENT_INACTIVE":
          throw new ConflictException({ message: error.message, code: error.code });
        case "ACCOUNT_NOT_FOUND":
        case "PARENT_NOT_FOUND":
        case "PARTY_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "PARENT_NOT_GROUP":
        case "COLOR_ON_CHILD":
        case "TYPE_MISMATCH":
        case "MOVE_INTO_SELF_OR_DESCENDANT":
          throw new BadRequestException({ message: error.message, code: error.code });
      }
    }
  }

  @Get("fiscal-periods")
  @RequirePermission("fiscal_period", "read")
  async listFiscalPeriods(@CurrentUser() actor: CurrentUserPayload): Promise<FiscalPeriodSummary[]> {
    const periods = await this.prisma.fiscalPeriod.findMany({
      where: { companyId: actor.companyId, status: "OPEN" },
      select: { id: true, periodNumber: true, startDate: true, endDate: true },
      orderBy: { startDate: "asc" },
    });
    return periods.map((p) => ({
      id: p.id,
      periodNumber: p.periodNumber,
      startDate: p.startDate.toISOString(),
      endDate: p.endDate.toISOString(),
    }));
  }

  // Cursor-based (docs/07-API-RULES.md §6: "Cursor-based for large or growing
  // sets") — journal entries accumulate for the life of the deployment, unlike
  // accounts/fiscal-periods above. `from`/`to` are the one whitelisted filter
  // (entryDate range) — combining a where-clause filter with cursor pagination is
  // standard Prisma and works correctly: the cursor just anchors position within
  // whatever the filtered, ordered set is.
  @Get("journal-entries")
  @RequirePermission("journal_entry", "read")
  async listJournalEntries(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: JournalEntriesQueryDto,
  ): Promise<JournalEntryListPage> {
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? "20", 10) || 20, 1), 100);
    const entries = await this.prisma.journalEntry.findMany({
      where: {
        companyId: actor.companyId,
        ...(query.from || query.to
          ? {
              entryDate: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      },
      select: {
        id: true,
        number: true,
        entryDate: true,
        currency: true,
        sourceDocumentType: true,
        sourceDocumentId: true,
        reversalOfEntryId: true,
        lines: { select: { debit: true, credit: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = entries.length > limit;
    const page = hasMore ? entries.slice(0, limit) : entries;

    // `number` (above) is the SOURCE DOCUMENT's own number (invoice, voucher...) —
    // docs/01-OPEN-DECISIONS.md §L: each document type has its own independent
    // series, so two entries from different modules can show the same `number`.
    // That is correct for traceability but makes this register — which lists every
    // source type together — look like it has duplicate numbers. See ledger-number.ts
    // for why `ledgerNumber` is computed here rather than stored.
    const ledgerNumberById = await ledgerNumbersByEntryId(
      this.prisma,
      actor.companyId,
      page.map((entry) => entry.id),
    );

    return {
      data: page.map((entry) => ({
        id: entry.id,
        number: entry.number,
        ledgerNumber: ledgerNumberById.get(entry.id) ?? entry.number,
        entryDate: entry.entryDate.toISOString(),
        currency: entry.currency,
        sourceDocumentType: entry.sourceDocumentType,
        sourceDocumentId: entry.sourceDocumentId,
        isReversal: entry.reversalOfEntryId !== null,
        // CLAUDE.md §1 invariant #3 / docs/04-DATA-MODEL-RULES.md §2: money is
        // never a float — even for a display-only list total, Money's decimal
        // arithmetic is used, never `Number(...)`.
        totalDebit: entry.lines
          .reduce((sum, line) => sum.add(Money.of(line.debit.toString(), entry.currency)), Money.zero(entry.currency))
          .toDecimalString(),
      })),
      pageInfo: {
        hasMore,
        nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      },
    };
  }

  // Every posted line in the range as CSV. Declared before ":id" so "export" is not read as an id.
  @Get("journal-entries/export")
  @RequirePermission("journal_entry", "read")
  async exportJournalEntries(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: JournalEntriesQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.journalExport.exportCsv(actor.companyId, query.from ? new Date(query.from) : null, query.to ? new Date(query.to) : null);
    this.sendFile(res, file);
  }

  @Get("journal-entries/:id")
  @RequirePermission("journal_entry", "read")
  async getJournalEntry(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
  ): Promise<JournalEntryDetail> {
    const entry = await this.prisma.journalEntry.findFirst({
      where: { id, companyId: actor.companyId },
      select: {
        id: true,
        number: true,
        entryDate: true,
        postingDate: true,
        currency: true,
        exchangeRate: true,
        sourceDocumentType: true,
        sourceDocumentId: true,
        reversalOf: { select: { number: true } },
        lines: {
          select: {
            id: true,
            debit: true,
            credit: true,
            description: true,
            account: { select: { id: true, code: true, name: true } },
            costCenter: { select: { code: true, name: true, nameAr: true } },
          },
          orderBy: { lineNumber: "asc" },
        },
      },
    });
    if (!entry) throw new NotFoundException("Journal entry not found");

    const totalDebit = entry.lines.reduce(
      (sum, line) => sum.add(Money.of(line.debit.toString(), entry.currency)),
      Money.zero(entry.currency),
    );
    const totalCredit = entry.lines.reduce(
      (sum, line) => sum.add(Money.of(line.credit.toString(), entry.currency)),
      Money.zero(entry.currency),
    );

    return {
      id: entry.id,
      number: entry.number,
      entryDate: entry.entryDate.toISOString(),
      postingDate: entry.postingDate.toISOString(),
      currency: entry.currency,
      exchangeRate: entry.exchangeRate?.toString() ?? null,
      sourceDocumentType: entry.sourceDocumentType,
      sourceDocumentId: entry.sourceDocumentId,
      isReversal: entry.reversalOf !== null,
      reversalOfEntryNumber: entry.reversalOf?.number ?? null,
      totalDebit: totalDebit.toDecimalString(),
      totalCredit: totalCredit.toDecimalString(),
      lines: entry.lines.map((line) => ({
        id: line.id,
        accountId: line.account.id,
        accountCode: line.account.code,
        accountName: line.account.name,
        debit: Money.of(line.debit.toString(), entry.currency).toDecimalString(),
        credit: Money.of(line.credit.toString(), entry.currency).toDecimalString(),
        description: line.description,
        costCenter: line.costCenter,
      })),
    };
  }

  // docs/05-ACCOUNTING-INTEGRITY-RULES.md §7: "Trial balance — must always be zero.
  // Expose it in development as a health check."
  @Get("trial-balance")
  @RequirePermission("trial_balance", "read")
  trialBalance(@CurrentUser() actor: CurrentUserPayload): Promise<TrialBalanceResult> {
    return this.trialBalanceService.compute(actor.companyId);
  }

  // docs/07-API-RULES.md §9: a single company's bounded report — not a batch or a
  // paginated export — so a synchronous response is fine; nothing here approaches
  // the "may exceed a few seconds" threshold that requires the 202+job-id pattern.
  // The trial balance for a period: opening balance, movement and closing balance per account.
  @Get("trial-balance/period")
  @RequirePermission("trial_balance", "read")
  trialBalanceForPeriod(@CurrentUser() actor: CurrentUserPayload, @Query() query: PeriodTrialBalanceQueryDto): Promise<PeriodTrialBalanceResult> {
    const { from, to } = defaultTrialBalancePeriod(query);
    return this.trialBalanceService.computeForPeriod(actor.companyId, from, to);
  }

  @Get("trial-balance/export")
  @RequirePermission("trial_balance", "read")
  async exportTrialBalance(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: TrialBalanceExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { from, to } = defaultTrialBalancePeriod(query);
    const file = await this.exportService.exportTrialBalance(actor.companyId, query.format, query.lang ?? "en", from, to);
    this.sendFile(res, file);
  }

  @Get("balance-sheet")
  @RequirePermission("balance_sheet", "read")
  balanceSheet(@CurrentUser() actor: CurrentUserPayload): Promise<BalanceSheetResult> {
    return this.balanceSheetService.compute(actor.companyId);
  }

  @Get("balance-sheet/export")
  @RequirePermission("balance_sheet", "read")
  async exportBalanceSheet(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: ExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.exportService.exportBalanceSheet(actor.companyId, query.format, query.lang ?? "en");
    this.sendFile(res, file);
  }

  @Get("cash-flow")
  @RequirePermission("income_statement", "read")
  cashFlow(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: IncomeStatementQueryDto,
  ): Promise<CashFlowResult> {
    return this.cashFlowService.compute(actor.companyId, new Date(query.from), new Date(query.to));
  }

  @Get("income-statement")
  @RequirePermission("income_statement", "read")
  incomeStatement(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: IncomeStatementQueryDto,
  ): Promise<IncomeStatementResult> {
    return this.incomeStatementService.compute(actor.companyId, new Date(query.from), new Date(query.to));
  }

  @Get("income-statement/export")
  @RequirePermission("income_statement", "read")
  async exportIncomeStatement(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: IncomeStatementExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.exportService.exportIncomeStatement(
      actor.companyId,
      query.format,
      query.lang ?? "en",
      new Date(query.from),
      new Date(query.to),
    );
    this.sendFile(res, file);
  }

  @Post("journal-entries")
  @RequirePermission("journal_entry", "create")
  async postJournalEntry(
    @Body() dto: PostJournalEntryDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<PostingResult> {
    await this.assertMayOverride(actor, dto.controlOverrideReason);
    const result = await this.mapControlError(this.engine.postEntry({
      ...(dto.controlOverrideReason !== undefined ? { controlOverrideReason: dto.controlOverrideReason } : {}),
      companyId: actor.companyId,
      fiscalPeriodId: dto.fiscalPeriodId,
      entryDate: new Date(dto.entryDate),
      postingDate: new Date(dto.postingDate),
      currency: dto.currency,
      ...(dto.exchangeRate !== undefined ? { exchangeRate: dto.exchangeRate } : {}),
      lines: dto.lines,
      sourceModule: "manual",
      sourceDocumentType: dto.sourceDocumentType ?? "manual",
      // The idempotency key is unique per genuine request and identical on a retry, so a retried manual entry is
      // recognised as the same one.
      sourceDocumentId: dto.sourceDocumentId ?? idempotencyKey,
      actorId: actor.id,
      correlationId,
      idempotencyKey,
    }));
    await this.auditOverride(actor, result.journalEntryId, dto.controlOverrideReason, correlationId);
    return result;
  }

  @Post("journal-entries/:id/reverse")
  @RequirePermission("journal_entry", "reverse")
  async reverseJournalEntry(
    @Param("id") id: string,
    @Body() dto: ReverseJournalEntryDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<PostingResult> {
    // Keep the scoped 404 response and repeat the company check under the reversal lock.
    const own = await this.prisma.journalEntry.findFirst({ where: { id, companyId: actor.companyId }, select: { id: true } });
    if (!own) throw new NotFoundException("Journal entry not found");
    await this.assertMayOverride(actor, dto.controlOverrideReason);
    const result = await this.mapControlError(
      this.engine.reverseEntry(id, dto.reason, actor.id, correlationId, dto.controlOverrideReason, actor.companyId),
    );
    await this.auditOverride(actor, result.journalEntryId, dto.controlOverrideReason, correlationId);
    return result;
  }

  private async assertMayOverride(actor: CurrentUserPayload, reason: string | undefined): Promise<void> {
    if (reason === undefined) return;
    if (!(await this.permissions.can(actor.id, "override_control", "journal_entry", actor.companyId))) {
      throw new ForbiddenException("Posting to a control account needs journal_entry:override_control");
    }
  }

  // Recorded only when the entry really did touch a control account (the engine stores the reason only then).
  private async auditOverride(actor: CurrentUserPayload, entryId: string, reason: string | undefined, correlationId: string): Promise<void> {
    if (reason === undefined) return;
    const entry = await this.prisma.journalEntry.findFirst({ where: { id: entryId, companyId: actor.companyId }, select: { controlOverrideReason: true } });
    if (!entry?.controlOverrideReason) return;
    await this.audit.log({ actorId: actor.id, action: "journal_entry.control_override", entityType: "JournalEntry", entityId: entryId, after: { reason: entry.controlOverrideReason }, correlationId });
  }

  private async mapControlError<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof ControlAccountError) throw new ConflictException({ message: error.message, code: error.code });
      throw error;
    }
  }

  // Sends the body directly via `res.send()` rather than returning it from the
  // handler — Nest's default response pipeline runs a non-string return value
  // (a Buffer included) through `res.json()`, which serializes a Buffer as
  // `{"type":"Buffer","data":[...]}` instead of writing raw bytes. Discovered by
  // actually downloading a PDF and checking its first bytes, not by reading Nest's
  // docs — the JSON output still reported `Content-Type: application/pdf`, which
  // made it look correct until the payload itself was inspected.
  private sendFile(res: Response, file: ExportedFile): void {
    res.header("Content-Type", file.contentType);
    res.header("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }
}
