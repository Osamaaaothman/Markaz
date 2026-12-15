import {
  AccountMappingError,
  PaymentError,
  PartyService,
  PosApprovalService,
  PosCatalogService,
  PosError,
  PosSaleService,
  PosSessionService,
  PosSetupService,
  SalesError,
  SalesInvoiceIssueError,
  UnmappedAccountError,
  cashierPerformance,
  listSessions,
  paymentCashAccounts,
  writeOutboxMessage,
  type IPermissionService,
  type SessionReport,
} from "@erp/core";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Ip,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  UnprocessableEntityException,
} from "@nestjs/common";
import { newId } from "@erp/shared";
import type { Response } from "express";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { Public } from "../auth/public.decorator.js";
import { localizedCompanyName } from "../common/company-name.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { toCsvDocument } from "../common/csv.util.js";
import { IdempotencyKey } from "../common/idempotency-key.decorator.js";
import { CompanyDocumentService } from "../documents/company-document.service.js";
import { getDocumentTranslator, type SupportedDocumentLanguage } from "../i18n/server-i18n.js";
import { PERMISSION_SERVICE } from "../identity/identity.tokens.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { NOTIFICATIONS_QUEUE } from "../notifications/notification.job.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  CartDto,
  CheckoutDto,
  CloseSessionDto,
  HoldDto,
  ItemProfileDto,
  MovementDto,
  OpenSessionDto,
  PinDto,
  PosSettingsDto,
  PromotionDto,
  QuickCustomerDto,
  RegisterDto,
  ReturnDto,
  TransferRequestDto,
  TransferStatusDto,
} from "./pos-dtos.js";
import { PosReceiptService } from "./pos-receipt.service.js";
import { reportRows, sessionReportHtml } from "./pos-report-export.js";

// The body carries the rule's own code so the till can say exactly what went wrong.
async function run<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof PosError) {
      const body = { message: error.message, code: error.code, lineNumber: error.lineNumber };
      if (error.code === "NOT_FOUND") throw new NotFoundException(body);
      if (error.code === "NOT_YOUR_REGISTER" || error.code === "APPROVAL_REJECTED") throw new ForbiddenException(body);
      if (error.code === "INVALID_AMOUNT" || error.code === "INVALID_QUANTITY") throw new UnprocessableEntityException(body);
      throw new ConflictException(body);
    }
    if (error instanceof SalesError || error instanceof PaymentError)
      throw new ConflictException({ message: error.message, code: error.code });
    if (error instanceof SalesInvoiceIssueError) throw new UnprocessableEntityException({ message: error.message, code: error.code });
    if (error instanceof UnmappedAccountError) throw new ConflictException({ message: error.message, code: "UNMAPPED_ACCOUNT" });
    if (error instanceof AccountMappingError) throw new ConflictException({ message: error.message, code: error.code });
    throw error;
  }
}

const languageOf = (value: string | undefined): SupportedDocumentLanguage => (value === "ar" ? "ar" : "en");

@Controller("v1")
export class PosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly setup: PosSetupService,
    private readonly sessions: PosSessionService,
    private readonly till: PosSaleService,
    private readonly catalog: PosCatalogService,
    private readonly approvals: PosApprovalService,
    private readonly parties: PartyService,
    private readonly receipts: PosReceiptService,
    private readonly documents: CompanyDocumentService,
    @Inject(PERMISSION_SERVICE) private readonly permissions: IPermissionService,
  ) {}

  // ── the till ──

  @RequirePermission("pos", "sell")
  @Get("pos/context")
  async context(@CurrentUser() user: CurrentUserPayload) {
    const { companyId } = user;
    const registers = (await this.setup.listRegisters(companyId)).filter(
      (r) => r.isActive && (r.cashierIds.length === 0 || r.cashierIds.includes(user.id)),
    );
    const [open, settings, approvers, warehouses, company, canApprove, canReturn, canRead, canManage] = await Promise.all([
      this.prisma.posSession.findMany({ where: { companyId, status: "OPEN" } }),
      this.setup.settings(companyId),
      this.approvals.approvers(companyId),
      this.prisma.warehouse.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, nameAr: true } }),
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { defaultCurrency: true } }),
      this.permissions.can(user.id, "approve", "pos"),
      this.permissions.can(user.id, "return", "pos"),
      this.permissions.can(user.id, "read", "pos"),
      this.permissions.can(user.id, "manage", "pos"),
    ]);
    return {
      userId: user.id,
      currency: company.defaultCurrency,
      can: { approve: canApprove, return: canReturn, read: canRead, manage: canManage },
      registers: registers.map((r) => {
        const session = open.find((s) => s.registerId === r.id);
        return {
          id: r.id,
          code: r.code,
          name: r.name,
          nameAr: r.nameAr,
          warehouseId: r.warehouseId,
          walkInCustomerId: r.walkInCustomerId,
          hasCard: r.cardAccountId !== null,
          blindClose: r.blindClose,
          maxDiscountPercent: r.maxDiscountPercent.toFixed(4),
          session: session ? { id: session.id, number: session.number, mine: session.cashierId === user.id } : null,
        };
      }),
      barcodeRules: settings.barcodeRules,
      approvers,
      warehouses,
    };
  }

  @RequirePermission("pos", "sell")
  @Get("pos/registers/:id/catalog")
  catalogFor(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Query("since") since?: string) {
    const from = since ? new Date(since) : undefined;
    if (from && Number.isNaN(from.getTime())) throw new BadRequestException("Invalid since");
    return run(this.catalog.catalog(user.companyId, id, from));
  }

  @RequirePermission("pos", "sell")
  @Post("pos/quote")
  quote(@CurrentUser() user: CurrentUserPayload, @Body() body: CartDto) {
    return run(this.till.quote(user.companyId, body));
  }

  @RequirePermission("pos", "sell")
  @Post("pos/sales")
  checkout(@CurrentUser() user: CurrentUserPayload, @Body() body: CheckoutDto, @IdempotencyKey() key: string, @CorrelationId() correlationId: string) {
    return run(this.till.checkout({ ...body, clientKey: key }, user, correlationId));
  }

  @RequirePermission("pos", "return")
  @Get("pos/sales/lookup")
  lookup(@CurrentUser() user: CurrentUserPayload, @Query("q") query?: string) {
    return run(this.till.findSale(user.companyId, query ?? ""));
  }

  @RequirePermission("pos", "return")
  @Post("pos/returns")
  refund(@CurrentUser() user: CurrentUserPayload, @Body() body: ReturnDto, @IdempotencyKey() key: string, @CorrelationId() correlationId: string) {
    return run(this.till.refund({ ...body, clientKey: key }, user, correlationId));
  }

  @RequirePermission("pos", "sell")
  @Get("pos/sessions/:id/transactions/:key")
  async recover(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Param("key") key: string) {
    return { transaction: await this.till.recover(user, id, key) };
  }

  @RequirePermission("pos", "sell")
  @Get("pos/sales/:id/receipt")
  receipt(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string) {
    return this.receipts.byId(user.companyId, id);
  }

  private readonly publicHits = new Map<string, { count: number; resetAt: number }>();

  // The digital receipt behind the printed link. Rate limited per address (one API process).
  @Public()
  @Get("public/pos-receipts/:token")
  publicReceipt(@Param("token") token: string, @Ip() ip: string) {
    const now = Date.now();
    if (this.publicHits.size > 10_000) this.publicHits.clear();
    const entry = this.publicHits.get(ip);
    if (!entry || entry.resetAt < now) this.publicHits.set(ip, { count: 1, resetAt: now + 60_000 });
    else if ((entry.count += 1) > 30) throw new HttpException("Too many requests", HttpStatus.TOO_MANY_REQUESTS);
    return this.receipts.byToken(token);
  }

  // ── sessions ──

  @RequirePermission("pos", "sell")
  @Post("pos/sessions")
  open(@CurrentUser() user: CurrentUserPayload, @Body() body: OpenSessionDto, @CorrelationId() correlationId: string) {
    return run(this.sessions.open(body.registerId, body.openingFloat, user, correlationId));
  }

  @RequirePermission("pos", "sell")
  @Post("pos/sessions/:id/movements")
  move(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Body() body: MovementDto, @CorrelationId() correlationId: string) {
    return run(this.sessions.move({ ...body, sessionId: id }, user, correlationId));
  }

  @RequirePermission("pos", "sell")
  @Post("pos/sessions/:id/close")
  async close(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Body() body: CloseSessionDto, @CorrelationId() correlationId: string) {
    const report = await run(this.sessions.close({ ...body, sessionId: id }, user, correlationId));
    await this.sendSummary(user.companyId, report, languageOf(body.language), correlationId);
    return report;
  }

  @RequirePermission("pos", "read")
  @Get("pos/sessions")
  list(@CurrentUser() user: CurrentUserPayload) {
    return listSessions(this.prisma, user.companyId);
  }

  @RequirePermission("pos", "sell")
  @Get("pos/sessions/:id/report")
  async report(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string) {
    return this.visibleReport(user, id);
  }

  @RequirePermission("pos", "sell")
  @Get("pos/sessions/:id/report/export")
  async export(
    @CurrentUser() user: CurrentUserPayload,
    @Param("id") id: string,
    @Res() response: Response,
    @Query("format") format?: string,
    @Query("language") language?: string,
  ) {
    const lang = languageOf(language);
    const report = await this.visibleReport(user, id);
    const t = await getDocumentTranslator(lang);
    const translate = (key: string): string => String(t(key));
    if (format === "csv") {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
      response.setHeader("Content-Disposition", `attachment; filename="${report.number}.csv"`);
      response.send(toCsvDocument(reportRows(report, translate)));
      return;
    }
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId }, select: { name: true, nameAr: true } });
    const pdf = await this.documents.render(user.companyId, lang, sessionReportHtml(report, lang, localizedCompanyName(company, lang), translate));
    response.setHeader("Content-Type", "application/pdf");
    response.setHeader("Content-Disposition", `attachment; filename="${report.number}.pdf"`);
    response.send(pdf);
  }

  // Reporting users need no permission to operate a register.
  @RequirePermission("pos", "read")
  @Get("pos/reports/:id")
  async managementReport(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string) {
    return run(this.sessions.report(user.companyId, id));
  }

  @RequirePermission("pos", "read")
  @Get("pos/reports/:id/export")
  async managementExport(
    @CurrentUser() user: CurrentUserPayload,
    @Param("id") id: string,
    @Res() response: Response,
    @Query("format") format?: string,
    @Query("language") language?: string,
  ) {
    return this.export(user, id, response, format, language);
  }

  @RequirePermission("pos", "read")
  @Get("pos/performance")
  performance(@CurrentUser() user: CurrentUserPayload, @Query("from") from?: string, @Query("to") to?: string) {
    const start = new Date(`${from ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const end = new Date(`${to ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException("Invalid dates");
    return cashierPerformance(this.prisma, user.companyId, start, new Date(end.getTime() + 86_400_000));
  }

  // ── customers, held orders, stock ──

  @RequirePermission("pos", "sell")
  @Get("pos/customers")
  customers(@CurrentUser() user: CurrentUserPayload, @Query("q") query?: string) {
    return this.catalog.customers(user.companyId, query ?? "");
  }

  @RequirePermission("pos", "sell")
  @Post("pos/customers")
  quickCustomer(@CurrentUser() user: CurrentUserPayload, @Body() body: QuickCustomerDto, @CorrelationId() correlationId: string) {
    return run(this.catalog.quickCustomer(this.parties, body, user, correlationId));
  }

  @RequirePermission("pos", "sell")
  @Get("pos/held")
  held(@CurrentUser() user: CurrentUserPayload, @Query("registerId") registerId?: string) {
    return this.catalog.heldCarts(user.companyId, registerId ?? "");
  }

  @RequirePermission("pos", "sell")
  @Post("pos/held")
  hold(@CurrentUser() user: CurrentUserPayload, @Body() body: HoldDto) {
    return run(this.catalog.hold(body, user));
  }

  @RequirePermission("pos", "sell")
  @Post("pos/held/:id/recall")
  recall(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string) {
    return run(this.catalog.recall(user.companyId, id));
  }

  @RequirePermission("pos", "sell")
  @Get("pos/items/:itemId/stock")
  stock(@CurrentUser() user: CurrentUserPayload, @Param("itemId") itemId: string) {
    return this.catalog.stockByWarehouse(user.companyId, itemId);
  }

  @RequirePermission("pos", "sell")
  @Post("pos/transfer-requests")
  requestTransfer(@CurrentUser() user: CurrentUserPayload, @Body() body: TransferRequestDto, @CorrelationId() correlationId: string) {
    return run(this.catalog.requestTransfer(body, user, correlationId));
  }

  @RequirePermission("pos", "read")
  @Get("pos/transfer-requests")
  transferRequests(@CurrentUser() user: CurrentUserPayload) {
    return this.catalog.transferRequests(user.companyId);
  }

  @RequirePermission("pos", "manage")
  @Post("pos/transfer-requests/:id/status")
  transferStatus(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Body() body: TransferStatusDto, @CorrelationId() correlationId: string) {
    return run(this.catalog.setTransferStatus(id, body.status, user, correlationId));
  }

  @RequirePermission("pos", "approve")
  @Post("pos/pin")
  setPin(@CurrentUser() user: CurrentUserPayload, @Body() body: PinDto, @CorrelationId() correlationId: string) {
    return run(this.approvals.setPin(body.pin, user, correlationId));
  }

  // ── setup ──

  @RequirePermission("pos", "manage")
  @Get("pos/setup-options")
  async options(@CurrentUser() user: CurrentUserPayload) {
    const { companyId } = user;
    const [warehouses, cashAccounts, bankAccounts, customers, egsUnits, users, taxCodes] = await Promise.all([
      this.prisma.warehouse.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, nameAr: true } }),
      paymentCashAccounts(this.prisma, companyId, "CASH"),
      paymentCashAccounts(this.prisma, companyId, "CARD"),
      this.prisma.party.findMany({
        where: { companyId, isActive: true, kind: { in: ["CUSTOMER", "CUSTOMER_SUPPLIER"] } },
        select: { id: true, name: true, nameAr: true },
        orderBy: { name: "asc" },
        take: 500,
      }),
      this.prisma.egsUnit.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { companyId, isActive: true }, select: { id: true, email: true } }),
      this.prisma.taxCode.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true, nameAr: true } }),
    ]);
    return { warehouses, cashAccounts, bankAccounts, customers, egsUnits, users, taxCodes };
  }

  @RequirePermission("pos", "manage")
  @Get("pos/registers")
  registers(@CurrentUser() user: CurrentUserPayload) {
    return this.setup.listRegisters(user.companyId);
  }

  @RequirePermission("pos", "manage")
  @Post("pos/registers")
  createRegister(@CurrentUser() user: CurrentUserPayload, @Body() body: RegisterDto, @CorrelationId() correlationId: string) {
    return run(this.setup.saveRegister(null, body, user, correlationId));
  }

  @RequirePermission("pos", "manage")
  @Put("pos/registers/:id")
  updateRegister(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Body() body: RegisterDto, @CorrelationId() correlationId: string) {
    return run(this.setup.saveRegister(id, body, user, correlationId));
  }

  @RequirePermission("pos", "manage")
  @Get("pos/items")
  async items(@CurrentUser() user: CurrentUserPayload, @Query("q") query?: string) {
    const { companyId } = user;
    const term = (query ?? "").trim();
    const items = await this.prisma.item.findMany({
      where: {
        companyId,
        isActive: true,
        ...(term ? { OR: [{ code: { contains: term, mode: "insensitive" } }, { name: { contains: term, mode: "insensitive" } }, { nameAr: { contains: term } }] } : {}),
      },
      orderBy: { code: "asc" },
      take: 100,
      select: { id: true, code: true, name: true, nameAr: true },
    });
    const profiles = await this.prisma.itemSalesProfile.findMany({ where: { companyId, itemId: { in: items.map((i) => i.id) } } });
    return items.map((i) => ({ ...i, price: profiles.find((p) => p.itemId === i.id)?.price.toFixed(2) ?? null }));
  }

  @RequirePermission("pos", "manage")
  @Get("pos/items/:itemId/profile")
  profile(@CurrentUser() user: CurrentUserPayload, @Param("itemId") itemId: string) {
    return this.setup.itemProfile(user.companyId, itemId);
  }

  @RequirePermission("pos", "manage")
  @Put("pos/items/:itemId/profile")
  saveProfile(@CurrentUser() user: CurrentUserPayload, @Param("itemId") itemId: string, @Body() body: ItemProfileDto, @CorrelationId() correlationId: string) {
    return run(this.setup.saveItemProfile(itemId, body, user, correlationId));
  }

  @RequirePermission("pos", "manage")
  @Get("pos/promotions")
  promotions(@CurrentUser() user: CurrentUserPayload) {
    return this.setup.listPromotions(user.companyId);
  }

  @RequirePermission("pos", "manage")
  @Post("pos/promotions")
  createPromotion(@CurrentUser() user: CurrentUserPayload, @Body() body: PromotionDto, @CorrelationId() correlationId: string) {
    return this.savePromotion(null, body, user, correlationId);
  }

  @RequirePermission("pos", "manage")
  @Put("pos/promotions/:id")
  updatePromotion(@CurrentUser() user: CurrentUserPayload, @Param("id") id: string, @Body() body: PromotionDto, @CorrelationId() correlationId: string) {
    return this.savePromotion(id, body, user, correlationId);
  }

  @RequirePermission("pos", "manage")
  @Get("pos/settings")
  settings(@CurrentUser() user: CurrentUserPayload) {
    return this.setup.settings(user.companyId);
  }

  @RequirePermission("pos", "manage")
  @Put("pos/settings")
  saveSettings(@CurrentUser() user: CurrentUserPayload, @Body() body: PosSettingsDto, @CorrelationId() correlationId: string) {
    return run(this.setup.saveSettings(body, user, correlationId));
  }

  private savePromotion(id: string | null, body: PromotionDto, user: CurrentUserPayload, correlationId: string) {
    const { startsOn, endsOn, ...rest } = body;
    return run(
      this.setup.savePromotion(
        id,
        { ...rest, startsOn: startsOn ? new Date(startsOn) : undefined, endsOn: endsOn ? new Date(endsOn) : undefined },
        user,
        correlationId,
      ),
    );
  }

  // Blind close: a cashier without pos:read counts the drawer without being told what should be in it.
  private async visibleReport(user: CurrentUserPayload, sessionId: string): Promise<SessionReport> {
    const report = await run(this.sessions.report(user.companyId, sessionId));
    if (await this.permissions.can(user.id, "read", "pos")) return report;
    const session = await this.prisma.posSession.findFirstOrThrow({ where: { id: sessionId, companyId: user.companyId } });
    if (session.cashierId !== user.id) throw new ForbiddenException();
    const register = await this.prisma.posRegister.findFirstOrThrow({ where: { id: session.registerId, companyId: user.companyId } });
    if (!register.blindClose || report.status === "CLOSED") return report;
    return {
      ...report,
      openingFloat: "0.0000",
      cashIn: "0.0000",
      cashOut: "0.0000",
      total: { sales: "0.0000", returns: "0.0000" },
      tax: { sales: "0.0000", returns: "0.0000" },
      byMethod: [],
      byCategory: [],
      topItems: [],
      cash: { expected: "0.0000", counted: null, variance: null },
      card: { expected: "0.0000", counted: null, variance: null },
    };
  }

  // End-of-day summary through the notifications outbox; the worker sends and retries it.
  private async sendSummary(companyId: string, report: SessionReport, language: SupportedDocumentLanguage, correlationId: string): Promise<void> {
    const { summaryEmails } = await this.setup.settings(companyId);
    if (summaryEmails.length === 0) return;
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, nameAr: true } });
    const t = await getDocumentTranslator(language);
    const message = String(
      t("pos.summary", {
        number: report.number,
        register: report.registerName,
        sales: Number(report.total.sales).toFixed(2),
        returns: Number(report.total.returns).toFixed(2),
        variance: Number(report.cash.variance ?? 0).toFixed(2),
      }),
    );
    for (const to of summaryEmails)
      await writeOutboxMessage(this.prisma, {
        companyId,
        topic: NOTIFICATIONS_QUEUE,
        payload: { to, language, recipientName: to, companyName: localizedCompanyName(company, language), message },
        correlationId: correlationId || newId(),
      });
  }
}
