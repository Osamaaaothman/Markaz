import { QuotationEmailService } from "./quotation-email.service.js";
import { SalesInvoiceEmailService } from "./sales-invoice-email.service.js";
import { Module } from "@nestjs/common";
import { SalesInvoiceIssueGuard } from "../compliance/sales-invoice-issue.guard.js";
import { ComplianceModule } from "../compliance/compliance.module.js";
import {
  AccountMappingService,
  FixedAssetDisposalService,
  SalesError,
  CreditControlService,
  GoodsDeliveryNoteService,
  PrismaAccountingEngine,
  PrismaNumberingService,
  QuotationService,
  SalesInvoiceService,
  SalesOrderService,
  type IAccountingEngine,
  type IAuditLogger,
} from "@erp/core";
import { AUDIT_LOGGER } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SALES_ENGINE, SALES_NUMBERING } from "./sales.tokens.js";
import { SalesInvoicePdfService } from "./sales-invoice-pdf.service.js";
import { SalesController } from "./sales.controller.js";
import { CreditControlController } from "./credit-control.controller.js";
import { AttachmentsModule } from "../attachments/attachments.module.js";
import type { EmailTransport } from "../notifications/email-transport.js";
import { EMAIL_TRANSPORT, MailModule } from "../notifications/mail.module.js";

// Same shape as the inventory and purchasing modules: stateless core services over PrismaService and
// a module-local accounting engine.
@Module({
  imports: [AttachmentsModule, MailModule, ComplianceModule],
  controllers: [SalesController, CreditControlController],
  providers: [
    { provide: SalesInvoiceEmailService, useFactory: (prisma: PrismaService, transport: EmailTransport) => new SalesInvoiceEmailService(prisma, transport), inject: [PrismaService, EMAIL_TRANSPORT] },
    { provide: QuotationEmailService, useFactory: (prisma: PrismaService, transport: EmailTransport) => new QuotationEmailService(prisma, transport), inject: [PrismaService, EMAIL_TRANSPORT] },
    { provide: SALES_NUMBERING, useFactory: () => new PrismaNumberingService() },
    {
      provide: SALES_ENGINE,
      useFactory: (prisma: PrismaService, numbering: PrismaNumberingService) => new PrismaAccountingEngine(prisma, numbering),
      inject: [PrismaService, SALES_NUMBERING],
    },
    {
      provide: QuotationService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new QuotationService(prisma, audit),
      inject: [PrismaService, AUDIT_LOGGER],
    },
    {
      provide: SalesOrderService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new SalesOrderService(prisma, audit),
      inject: [PrismaService, AUDIT_LOGGER],
    },
    {
      provide: GoodsDeliveryNoteService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new GoodsDeliveryNoteService(prisma, audit),
      inject: [PrismaService, AUDIT_LOGGER],
    },
    {
      provide: SalesInvoiceService,
      useFactory: (prisma: PrismaService, engine: IAccountingEngine, audit: IAuditLogger, guard: SalesInvoiceIssueGuard) => {
        const mappings = new AccountMappingService(prisma, audit);
        const assetSales = new FixedAssetDisposalService(prisma, engine, mappings, audit);
        return new SalesInvoiceService(prisma, engine, mappings, audit, guard.validate, guard.validateVoid, {
          // REVIEW: returning a sold asset by credit note is refused; the asset and the invoice would stop agreeing.
          beforeCreditNote: async (tx, companyId, salesInvoiceId) => {
            if (await tx.fixedAssetDisposal.findFirst({ where: { companyId, salesInvoiceId, reversedAt: null } })) {
              throw new SalesError("INVALID_RETURN", "This invoice sold a fixed asset; it cannot be returned by credit note");
            }
          },
          afterVoid: (tx, salesInvoiceId, actor, correlationId) => assetSales.reverseSale(tx, salesInvoiceId, actor, correlationId),
        });
      },
      inject: [PrismaService, SALES_ENGINE, AUDIT_LOGGER, SalesInvoiceIssueGuard],
    },
    { provide: CreditControlService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new CreditControlService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    SalesInvoicePdfService,
  ],
  // The chat bots read invoices and hand out the same invoice PDF (apps/api/src/bots).
  exports: [SalesInvoiceService, SalesInvoicePdfService],
})
export class SalesModule {}
