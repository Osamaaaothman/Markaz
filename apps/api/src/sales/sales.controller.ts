import { SalesInvoiceIssueError } from "@erp/core";
import { QuotationEmailError, QuotationEmailService } from "./quotation-email.service.js";
import { EmailHistoryQueryDto } from "./dto/email-history-query.dto.js";
import { InvoiceEmailError, SalesInvoiceEmailService } from "./sales-invoice-email.service.js";
import { newId } from "@erp/shared";
import { OptionalIdempotencyKey } from "../common/idempotency-key.decorator.js";
import { UnprocessableEntityException, BadRequestException, Body, ConflictException, Controller, Get, HttpException, Inject, NotFoundException, Param, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  GoodsDeliveryNoteError,
  GoodsDeliveryNoteService,
  QuotationService,
  SalesError,
  SalesInvoiceService,
  SalesOrderService,
  UnmappedAccountError,
  type GoodsDeliveryNoteCreated,
  type GoodsDeliveryNoteDetail,
  type GoodsDeliveryNoteListPage,
  type QuotationDetail,
  type QuotationListPage,
  type QuotationSummary,
  type SalesInvoiceDetail,
  type SalesInvoiceListPage,
  type SalesInvoiceResult,
  type SalesOrderCreated,
  type SalesOrderDetail,
  type SalesOrderListPage,
  AttachmentService,
} from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { IdempotencyKey } from "../common/idempotency-key.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { CompanyDocumentService } from "../documents/company-document.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { getDocumentTranslator, SUPPORTED_DOCUMENT_LANGUAGES, type SupportedDocumentLanguage } from "../i18n/server-i18n.js";
import { ComplianceAdminService } from "../compliance/compliance-admin.service.js";
import { SalesInvoicePdfService } from "./sales-invoice-pdf.service.js";
import { loadVoucherJournal, voucherJournalHtml } from "../payments/exports/voucher-journal.js";
import { renderReportShell } from "../accounting/exports/report-document.util.js";
import { quotationToPdfHtml } from "./exports/quotation-export.js";
import { salesOrderToPdfHtml } from "./exports/sales-order-export.js";
import { goodsDeliveryNoteToPdfHtml } from "./exports/goods-delivery-note-export.js";
import { quotationEmailContent } from "./exports/quotation-email-template.js";
import { localizedCompanyName } from "../common/company-name.js";
import { EMAIL_TRANSPORT } from "../notifications/mail.module.js";
import { type EmailTransport } from "../notifications/email-transport.js";
import {
  ConvertQuotationDto,
  CreateCreditNoteDto,
  CreateDebitNoteDto,
  VoidRejectedInvoiceDto,
  CreateGoodsDeliveryNoteDto,
  CreateQuotationDto,
  CreateSalesInvoiceDto,
  CreateSalesOrderDto,
  GoodsDeliveryNotesQueryDto,
  QuotationEmailPreviewDto,
  QuotationsQueryDto,
  SalesInvoicesQueryDto,
  SalesOrdersQueryDto,
  SendQuotationEmailDto,
} from "./dto/sales-dtos.js";

const COMPANY_DOCUMENT_SELECT = {
  name: true,
  nameAr: true,
  vatNumber: true,
  crNumber: true,
  streetName: true,
  additionalStreetName: true,
  buildingNumber: true,
  additionalNumber: true,
  district: true,
  city: true,
  postalCode: true,
  phone: true,
} as const;

function sellerAddressOf(company: { streetName: string | null; additionalStreetName: string | null; buildingNumber: string | null; additionalNumber: string | null; district: string | null; city: string | null; postalCode: string | null }, language: SupportedDocumentLanguage): string | null {
  const sep = language === "ar" ? "، " : ", ";
  const buildingPart = [company.buildingNumber, company.additionalNumber].filter((p): p is string => Boolean(p?.trim())).join("-");
  const addressParts = [company.streetName, company.additionalStreetName, company.district, company.city, company.postalCode].filter((p): p is string => Boolean(p?.trim()));
  return [buildingPart, ...addressParts].filter(Boolean).join(sep).trim() || null;
}

// Maps a sales rule that failed to an HTTP status. The body carries the rule's own code (and the
// line it is about) so the screen can say exactly what went wrong; the error filter passes it through.
export async function mapSalesErrors<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof SalesInvoiceIssueError) throw new UnprocessableEntityException({ code: error.code, message: error.message });
    if (error instanceof UnmappedAccountError) throw new BadRequestException(error.message);
    if (error instanceof GoodsDeliveryNoteError) {
      const body = { message: error.message, code: error.code };
      switch (error.code) {
        case "NOT_FOUND":
        case "ORDER_NOT_FOUND":
        case "WAREHOUSE_NOT_FOUND":
          throw new NotFoundException(body);
        case "ORDER_CANCELLED":
        case "OVER_DELIVERY":
          throw new ConflictException(body);
        default:
          throw new BadRequestException(body);
      }
    }
    if (!(error instanceof SalesError)) throw error;
    const body = { message: error.message, code: error.code, ...(error.lineNumber !== undefined ? { lineNumber: error.lineNumber } : {}) };
    switch (error.code) {
      case "NOT_FOUND":
      case "CUSTOMER_NOT_FOUND":
      case "ITEM_NOT_FOUND":
      case "TAX_CODE_NOT_FOUND":
      case "WAREHOUSE_NOT_FOUND":
      case "ORDER_LINE_NOT_FOUND":
      case "ACCOUNT_NOT_FOUND":
      case "EGS_UNIT_NOT_FOUND":
        throw new NotFoundException(body);
      case "INVALID_STATE":
      case "INSUFFICIENT_STOCK":
      case "OVER_RETURN":
      case "OVER_INVOICED":
      case "DELIVERY_OVER_INVOICED":
      case "DELIVERY_WAREHOUSE_MISMATCH":
      case "OVER_CONVERTED":
      case "CUSTOMER_MISMATCH":
      case "CREDIT_EXCEEDS_INVOICE":
      case "DEBIT_EXCEEDS_INVOICE":
      case "NOT_AN_INVOICE":
      case "EGS_UNIT_REQUIRED":
      case "ALREADY_VOIDED":
      case "VOID_NOT_ALLOWED":
      case "VOIDED_INVOICE":
        throw new ConflictException(body);
      default:
        throw new BadRequestException(body);
    }
  }
}

async function mapInvoiceEmailErrors<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof InvoiceEmailError) throw new HttpException({ code: error.code }, error.status);
    throw error;
  }
}

@Controller("v1")
export class SalesController {
  constructor(private readonly documents: CompanyDocumentService,
    private readonly quotationEmails: QuotationEmailService,
    private readonly invoiceEmails: SalesInvoiceEmailService,
    private readonly quotations: QuotationService,
    private readonly orders: SalesOrderService,
    private readonly deliveryNotes: GoodsDeliveryNoteService,
    private readonly invoices: SalesInvoiceService,
    private readonly prisma: PrismaService,
    private readonly attachments: AttachmentService,
    @Inject(EMAIL_TRANSPORT) private readonly emailTransport: EmailTransport,
    private readonly compliance: ComplianceAdminService,
    private readonly invoicePdfs: SalesInvoicePdfService,
  ) {}

  // Shared by the quotation PDF, preview and send endpoints: the company's own identity as it
  // appears on an outgoing document, and its logo as a data URI (never a remote URL).
  private async loadSellerContext(companyId: string, language: SupportedDocumentLanguage) {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: COMPANY_DOCUMENT_SELECT });
    const logo = await this.attachments.getCompanyLogo(companyId).catch(() => null);
    return {
      companyName: localizedCompanyName(company, language),
      logoDataUri: logo ? `data:${logo.contentType};base64,${Buffer.from(logo.bytes).toString("base64")}` : undefined,
      sellerVatNumber: company.vatNumber,
      sellerCrNumber: company.crNumber,
      sellerAddress: sellerAddressOf(company, language),
      sellerPhone: company.phone,
    };
  }

  // ── Quotations ──────────────────────────────────────────────────────────────

  @Get("quotations")
  @RequirePermission("quotation", "read")
  listQuotations(@CurrentUser() actor: CurrentUserPayload, @Query() query: QuotationsQueryDto): Promise<QuotationListPage> {
    return this.quotations.list(actor.companyId, query);
  }

  @Get("quotations/:id")
  @RequirePermission("quotation", "read")
  getQuotation(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<QuotationDetail> {
    return mapSalesErrors(this.quotations.get(actor.companyId, id));
  }

  @Post("quotations")
  @RequirePermission("quotation", "create")
  createQuotation(@Body() dto: CreateQuotationDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string, @OptionalIdempotencyKey() submissionKey?: string): Promise<QuotationSummary> {
    return mapSalesErrors(
      this.quotations.create(
        {
          customerId: dto.customerId,
          quotationDate: new Date(dto.quotationDate),
          ...(dto.validUntil !== undefined ? { validUntil: new Date(dto.validUntil) } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          lines: dto.lines,
        },
        actor,
        correlationId,
        submissionKey,
      ),
    );
  }

  @Post("quotations/:id/convert")
  @RequirePermission("sales_order", "create")
  convertQuotation(
    @Param("id") id: string,
    @Body() dto: ConvertQuotationDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<SalesOrderCreated> {
    return mapSalesErrors(this.orders.createFromQuotation(id, dto.orderDate ? new Date(dto.orderDate) : new Date(), actor, correlationId, dto.lines, dto.creditOverrideReason));
  }

  @Post("quotations/:id/reject")
  @RequirePermission("quotation", "update")
  rejectQuotation(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string): Promise<QuotationSummary> {
    return mapSalesErrors(this.quotations.reject(id, actor, correlationId));
  }

  @Post("quotations/:id/cancel")
  @RequirePermission("quotation", "update")
  cancelQuotation(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string): Promise<QuotationSummary> {
    return mapSalesErrors(this.quotations.cancel(id, actor, correlationId));
  }

  @Get("quotations/:id/pdf")
  @RequirePermission("quotation", "read")
  async quotationPdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const pdf = await this.renderQuotationPdf(actor.companyId, id, language);
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${pdf.fileName}"`);
    res.send(pdf.bytes);
  }

  async renderQuotationPdf(companyId: string, id: string, language: SupportedDocumentLanguage) {
    const quotation = await mapSalesErrors(this.quotations.get(companyId, id));
    const seller = await this.loadSellerContext(companyId, language);
    const customerDetails = await this.documents.party(companyId, quotation.customerId);
    const html = await quotationToPdfHtml({ customerDetails, quotation, language, ...seller });
    return { fileName: `${quotation.number}.pdf`, bytes: await this.documents.render(companyId, language, html) };
  }

  // What "Send" will actually mail, rendered up front so the user can check it before anything
  // leaves this server. No attempt is a send — it only reads the quotation and the company profile.
  @Post("quotations/:id/email/preview")
  @RequirePermission("quotation", "read")
  async previewQuotationEmail(
    @Param("id") id: string,
    @Body() dto: QuotationEmailPreviewDto,
    @CurrentUser() actor: CurrentUserPayload,
  ): Promise<{ html: string; text: string; subject: string; defaultRecipient: string | null; deliveryConfigured: boolean }> {
    const quotation = await mapSalesErrors(this.quotations.get(actor.companyId, id));
    const seller = await this.loadSellerContext(actor.companyId, dto.language);
    const { html, text, subject } = await quotationEmailContent({ quotation, language: dto.language, companyName: seller.companyName, logoDataUri: seller.logoDataUri, sellerPhone: seller.sellerPhone, sellerAddress: seller.sellerAddress });
    return { html, text, subject, defaultRecipient: quotation.customerEmail, deliveryConfigured: this.emailTransport.configured !== false };
  }

  private async mapEmailErrors<T>(work: Promise<T>): Promise<T> {
    try { return await work; } catch (error) {
      if (error instanceof QuotationEmailError) throw new HttpException({ code: error.code, attemptId: error.attemptId }, error.status);
      throw error;
    }
  }

  @Get("quotations/:id/email/history")
  @RequirePermission("quotation", "read")
  emailHistory(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @Query() query: EmailHistoryQueryDto) {
    return this.mapEmailErrors(this.quotationEmails.history(actor.companyId, id, query.cursor));
  }

  @Post("quotations/:id/email/:attemptId/refresh")
  @RequirePermission("quotation", "read")
  refreshEmailStatus(@Param("id") id: string, @Param("attemptId") attemptId: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return this.mapEmailErrors(this.quotationEmails.refresh(actor.companyId, id, attemptId, actor.id, correlationId));
  }

  @Post("quotations/:id/email/send")
  @RequirePermission("quotation", "create")
  async sendQuotationEmail(@Param("id") id: string, @Body() dto: SendQuotationEmailDto,
    @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string, @OptionalIdempotencyKey() key?: string): Promise<{ sentAt: string; attemptId: string }> {
    return this.mapEmailErrors(this.quotationEmails.send(id, dto, actor, correlationId, key ?? newId(), async () => {
      const quotation = await mapSalesErrors(this.quotations.get(actor.companyId, id));
      const seller = await this.loadSellerContext(actor.companyId, dto.language);
      const content = await quotationEmailContent({ quotation, language: dto.language, companyName: seller.companyName, logoDataUri: seller.logoDataUri, sellerPhone: seller.sellerPhone, sellerAddress: seller.sellerAddress });
      const pdf = await this.documents.render(actor.companyId, dto.language, await quotationToPdfHtml({ customerDetails: await this.documents.party(actor.companyId, quotation.customerId), quotation, language: dto.language, ...seller }));
      return { ...content, to: dto.to, attachments: [{ filename: `${quotation.number}.pdf`, content: pdf, contentType: "application/pdf" }] };
    }));
  }

  // ── Sales orders ────────────────────────────────────────────────────────────

  @Get("sales-orders")
  @RequirePermission("sales_order", "read")
  listOrders(@CurrentUser() actor: CurrentUserPayload, @Query() query: SalesOrdersQueryDto): Promise<SalesOrderListPage> {
    return this.orders.list(actor.companyId, query);
  }

  @Get("sales-orders/:id")
  @RequirePermission("sales_order", "read")
  getOrder(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<SalesOrderDetail> {
    return mapSalesErrors(this.orders.get(actor.companyId, id));
  }

  // A printable copy of the sales order, in the requested language. Not a ZATCA document.
  @Get("sales-orders/:id/pdf")
  @RequirePermission("sales_order", "read")
  async orderPdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const order = await mapSalesErrors(this.orders.get(actor.companyId, id));
    const seller = await this.loadSellerContext(actor.companyId, language);
    const pdf = await this.documents.render(actor.companyId, language, await salesOrderToPdfHtml({ order, language, ...seller }));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${order.number}.pdf"`);
    res.send(pdf);
  }

  @Post("sales-orders")
  @RequirePermission("sales_order", "create")
  createOrder(@Body() dto: CreateSalesOrderDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string, @OptionalIdempotencyKey() submissionKey?: string, requestHash?: string): Promise<SalesOrderCreated> {
    return mapSalesErrors(
      this.orders.create(
        { customerId: dto.customerId, orderDate: new Date(dto.orderDate), ...(dto.notes !== undefined ? { notes: dto.notes } : {}), lines: dto.lines, creditOverrideReason: dto.creditOverrideReason },
        actor,
        correlationId,
        submissionKey, requestHash,
      ),
    );
  }

  @Post("sales-orders/:id/cancel")
  @RequirePermission("sales_order", "cancel")
  cancelOrder(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string): Promise<SalesOrderCreated> {
    return mapSalesErrors(this.orders.cancel(id, actor, correlationId));
  }

  // ── Goods delivery notes ────────────────────────────────────────────────────
  // A storekeeper's handover record printed before the invoice — no prices, no stock movement
  // (docs/01-OPEN-DECISIONS.md E1). Optional, not a gate before invoicing.

  @Get("goods-delivery-notes")
  @RequirePermission("sales_delivery_note", "read")
  listDeliveryNotes(@CurrentUser() actor: CurrentUserPayload, @Query() query: GoodsDeliveryNotesQueryDto): Promise<GoodsDeliveryNoteListPage> {
    return this.deliveryNotes.list(actor.companyId, query);
  }

  @Get("goods-delivery-notes/:id")
  @RequirePermission("sales_delivery_note", "read")
  getDeliveryNote(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<GoodsDeliveryNoteDetail> {
    return mapSalesErrors(this.deliveryNotes.getById(id, actor.companyId));
  }

  @Post("goods-delivery-notes")
  @RequirePermission("sales_delivery_note", "create")
  createDeliveryNote(
    @Body() dto: CreateGoodsDeliveryNoteDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @OptionalIdempotencyKey() submissionKey?: string,
  ): Promise<GoodsDeliveryNoteCreated> {
    return mapSalesErrors(
      this.deliveryNotes.create(
        {
          salesOrderId: dto.salesOrderId,
          deliveryDate: new Date(dto.deliveryDate),
          ...(dto.warehouseId !== undefined ? { warehouseId: dto.warehouseId } : {}),
          ...(dto.driverName !== undefined ? { driverName: dto.driverName } : {}),
          ...(dto.receiverName !== undefined ? { receiverName: dto.receiverName } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          lines: dto.lines,
        },
        actor,
        correlationId,
        submissionKey,
      ),
    );
  }

  @Get("goods-delivery-notes/:id/pdf")
  @RequirePermission("sales_delivery_note", "read")
  async deliveryNotePdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const note = await mapSalesErrors(this.deliveryNotes.getById(id, actor.companyId));
    const seller = await this.loadSellerContext(actor.companyId, language);
    const pdf = await this.documents.render(actor.companyId, language, await goodsDeliveryNoteToPdfHtml({ customerDetails: await this.documents.party(actor.companyId, note.customerId), note, language, ...seller }));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${note.number}.pdf"`);
    res.send(pdf);
  }

  // ── Invoices and credit notes ───────────────────────────────────────────────

  @Get("sales-invoices")
  @RequirePermission("sales_invoice", "read")
  listInvoices(@CurrentUser() actor: CurrentUserPayload, @Query() query: SalesInvoicesQueryDto): Promise<SalesInvoiceListPage> {
    return this.invoices.list(actor.companyId, query);
  }

  @Get("sales-invoices/:id")
  @RequirePermission("sales_invoice", "read")
  getInvoice(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<SalesInvoiceDetail> {
    return mapSalesErrors(this.invoices.get(actor.companyId, id));
  }

  // A printable copy of the posted invoice or credit note, in the requested language.
  @Get("sales-invoices/:id/pdf")
  @RequirePermission("sales_invoice", "read")
  async invoicePdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const pdf = await mapSalesErrors(this.invoicePdfs.render(actor.companyId, id, language));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${pdf.fileName}"`);
    res.send(pdf.bytes);
  }

  @Get("sales-invoices/:id/email")
  @RequirePermission("sales_invoice", "read")
  invoiceEmailHistory(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapInvoiceEmailErrors(this.invoiceEmails.history(actor.companyId, id));
  }

  @Post("sales-invoices/:id/email")
  @RequirePermission("sales_invoice", "create")
  sendInvoiceEmail(@Param("id") id: string, @Body() dto: SendQuotationEmailDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string, @OptionalIdempotencyKey() key?: string) {
    return mapInvoiceEmailErrors(
      this.invoiceEmails.send(id, dto, actor, correlationId, key ?? newId(), async () => {
        const pdf = await this.invoicePdfs.render(actor.companyId, id, dto.language);
        const number = pdf.fileName.replace(/\.pdf$/, "");
        const xml = await this.invoiceEmails.xmlAttachment(actor.companyId, id, number);
        const t = await getDocumentTranslator(dto.language);
        const company = await this.loadSellerContext(actor.companyId, dto.language);
        const text = t("invoiceEmail.body", { number, company: company.companyName });
        const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
        return {
          to: dto.to,
          subject: t("invoiceEmail.subject", { number, company: company.companyName }),
          text,
          html: `<p dir="${dto.language === "ar" ? "rtl" : "ltr"}">${safe}</p>`,
          attachments: [{ filename: pdf.fileName, content: pdf.bytes, contentType: "application/pdf" }, ...(xml ? [xml] : [])],
        };
      }),
    );
  }

  @Post("sales-invoices/:id/email/:attemptId/refresh")
  @RequirePermission("sales_invoice", "read")
  refreshInvoiceEmail(@Param("id") id: string, @Param("attemptId") attemptId: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapInvoiceEmailErrors(this.invoiceEmails.refresh(actor.companyId, id, attemptId));
  }

  // The posted entry on its own sheet — never part of the customer's copy of the invoice.
  @Get("sales-invoices/:id/journal/pdf")
  @RequirePermission("journal_entry", "read")
  async invoiceJournalPdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const invoice = await mapSalesErrors(this.invoices.get(actor.companyId, id));
    const seller = await this.loadSellerContext(actor.companyId, language);
    const journal = await loadVoucherJournal(this.prisma, actor.companyId, invoice.journalEntryId);
    const t = await getDocumentTranslator(language);
    const title = `${t("voucherJournal.title")} ${journal.number}`;
    const html = renderReportShell({
      language,
      documentTitle: title,
      companyName: seller.companyName,
      ...(seller.logoDataUri ? { logoDataUri: seller.logoDataUri } : {}),
      title,
      subtitle: invoice.number,
      bodyHtml: voucherJournalHtml(journal, language, t),
    });
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${journal.number}.pdf"`);
    res.send(await this.documents.render(actor.companyId, language, html));
  }

  @Post("sales-invoices")
  @RequirePermission("sales_invoice", "create")
  createInvoice(
    @Body() dto: CreateSalesInvoiceDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
    // The assistant opts into a stricter posting check. Interactive invoices
    // keep the existing explicit shortage workflow. Never taken from the body.
    requireStockOnHand = false,
  ): Promise<SalesInvoiceResult> {
    return mapSalesErrors(
      this.invoices.createInvoice(
        {
          customerId: dto.customerId,
          ...(requireStockOnHand ? { requireStockOnHand } : {}),
          invoiceDate: new Date(dto.invoiceDate),
          ...(dto.goodsDeliveryNoteId !== undefined ? { goodsDeliveryNoteId: dto.goodsDeliveryNoteId } : {}),
          ...(dto.actualDeliveryDate !== undefined ? { actualDeliveryDate: new Date(dto.actualDeliveryDate) } : {}),
          ...(dto.dueDate !== undefined ? { dueDate: new Date(dto.dueDate) } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.egsUnitId !== undefined ? { egsUnitId: dto.egsUnitId } : {}),
          ...(dto.paymentMeansCode !== undefined ? { paymentMeansCode: dto.paymentMeansCode } : {}),
          lines: dto.lines,
          creditOverrideReason: dto.creditOverrideReason,
        },
        actor,
        correlationId,
        idempotencyKey,
      ),
    );
  }

  @Post("sales-invoices/:id/credit-notes")
  @RequirePermission("credit_note", "create")
  createCreditNote(
    @Param("id") id: string,
    @Body() dto: CreateCreditNoteDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<SalesInvoiceResult> {
    return mapSalesErrors(
      this.invoices.createCreditNote(
        {
          originalInvoiceId: id,
          creditDate: new Date(dto.creditDate),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.egsUnitId !== undefined ? { egsUnitId: dto.egsUnitId } : {}),
          ...(dto.paymentMeansCode !== undefined ? { paymentMeansCode: dto.paymentMeansCode } : {}),
          lines: dto.lines,
        },
        actor,
        correlationId,
        idempotencyKey,
      ),
    );
  }

  @Post("sales-invoices/:id/debit-notes")
  @RequirePermission("debit_note", "create")
  createDebitNote(
    @Param("id") id: string,
    @Body() dto: CreateDebitNoteDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<SalesInvoiceResult> {
    return mapSalesErrors(
      this.invoices.createDebitNote(
        {
          originalInvoiceId: id,
          debitDate: new Date(dto.debitDate),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.egsUnitId !== undefined ? { egsUnitId: dto.egsUnitId } : {}),
          ...(dto.paymentMeansCode !== undefined ? { paymentMeansCode: dto.paymentMeansCode } : {}),
          lines: dto.lines,
        },
        actor,
        correlationId,
        idempotencyKey,
      ),
    );
  }

  // Voids an invoice ZATCA rejected (reversing entry + stock back), so a corrected one can be issued.
  @Post("sales-invoices/:id/void-rejected")
  @RequirePermission("sales_invoice", "void_rejected")
  voidRejectedInvoice(
    @Param("id") id: string,
    @Body() dto: VoidRejectedInvoiceDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<{ readonly id: string; readonly journalEntryId: string }> {
    return mapSalesErrors(this.invoices.voidRejectedInvoice({ invoiceId: id, reason: dto.reason }, actor, correlationId));
  }
}
