import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { BankReconciliationError, BankReconciliationService, StatementParseError } from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { IdempotencyKey } from "../common/idempotency-key.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import {
  AccountBodyDto,
  ClearedDto,
  CreateBankEntryDto,
  CreateBankRuleDto,
  ImportStatementDto,
  LinesQueryDto,
  MatchDto,
  ReportQueryDto,
} from "./banking.dtos.js";

async function mapErrors<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof StatementParseError) {
      throw new BadRequestException({ message: error.message, code: `STATEMENT_${error.code}`, ...(error.row ? { lineNumber: error.row } : {}) });
    }
    if (!(error instanceof BankReconciliationError)) throw error;
    const body = { message: error.message, code: error.code };
    if (error.code.endsWith("_NOT_FOUND")) throw new NotFoundException(body);
    if (error.code === "ALREADY_MATCHED") throw new ConflictException(body);
    throw new BadRequestException(body);
  }
}

@Controller("v1/bank-reconciliation")
export class BankingController {
  constructor(private readonly banking: BankReconciliationService) {}

  @Get("mapping")
  @RequirePermission("bank_reconciliation", "read")
  async mapping(@CurrentUser() actor: CurrentUserPayload, @Query() query: AccountBodyDto) {
    return { mapping: await this.banking.importMapping(actor.companyId, query.accountId) };
  }

  @Post("statements")
  @RequirePermission("bank_reconciliation", "manage")
  importStatement(@Body() dto: ImportStatementDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapErrors(this.banking.importStatement(dto, actor, correlationId));
  }

  @Get("lines")
  @RequirePermission("bank_reconciliation", "read")
  lines(@CurrentUser() actor: CurrentUserPayload, @Query() query: LinesQueryDto) {
    return this.banking.listLines(actor.companyId, query.accountId, query.status ?? "UNMATCHED", query.cursor);
  }

  @Get("lines/:id/candidates")
  @RequirePermission("bank_reconciliation", "read")
  candidates(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapErrors(this.banking.candidates(actor.companyId, id));
  }

  @Post("auto-match")
  @RequirePermission("bank_reconciliation", "manage")
  autoMatch(@Body() dto: AccountBodyDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapErrors(this.banking.autoMatch(dto.accountId, actor, correlationId));
  }

  @Post("lines/:id/match")
  @RequirePermission("bank_reconciliation", "manage")
  async match(@Param("id") id: string, @Body() dto: MatchDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapErrors(this.banking.match(id, dto.journalEntryLineIds, actor, correlationId));
    return { ok: true };
  }

  @Post("lines/:id/unmatch")
  @RequirePermission("bank_reconciliation", "manage")
  async unmatch(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapErrors(this.banking.unmatch(id, actor, correlationId));
    return { ok: true };
  }

  @Post("lines/:id/entry")
  @RequirePermission("bank_reconciliation", "manage")
  createEntry(
    @Param("id") id: string,
    @Body() dto: CreateBankEntryDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return mapErrors(this.banking.createEntry(id, dto, actor, correlationId, idempotencyKey));
  }

  @Post("cleared")
  @RequirePermission("bank_reconciliation", "manage")
  async cleared(@Body() dto: ClearedDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapErrors(this.banking.setCleared(dto.accountId, dto.journalEntryLineIds, dto.cleared, actor, correlationId));
    return { ok: true };
  }

  @Get("report")
  @RequirePermission("bank_reconciliation", "read")
  report(@CurrentUser() actor: CurrentUserPayload, @Query() query: ReportQueryDto) {
    return mapErrors(this.banking.report(actor.companyId, query.accountId, new Date(query.asOf.slice(0, 10))));
  }

  @Get("rules")
  @RequirePermission("bank_reconciliation", "read")
  rules(@CurrentUser() actor: CurrentUserPayload) {
    return this.banking.listRules(actor.companyId);
  }

  @Post("rules")
  @RequirePermission("bank_reconciliation", "manage")
  createRule(@Body() dto: CreateBankRuleDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapErrors(this.banking.createRule(dto, actor, correlationId));
  }

  @Delete("rules/:id")
  @RequirePermission("bank_reconciliation", "manage")
  async deleteRule(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapErrors(this.banking.deleteRule(id, actor, correlationId));
    return { ok: true };
  }
}
