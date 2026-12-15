import { Module } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import {
  AccountMappingService,
  PartyService,
  PaymentService,
  PosApprovalService,
  PosCatalogService,
  PosSaleService,
  PosSessionService,
  PosSetupService,
  PrismaAccountingEngine,
  PrismaNumberingService,
  SalesInvoiceService,
  type IAuditLogger,
  type IPermissionService,
} from "@erp/core";
import { ComplianceModule } from "../compliance/compliance.module.js";
import { AUDIT_LOGGER, PERMISSION_SERVICE } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SalesModule } from "../sales/sales.module.js";
import { PosReceiptService } from "./pos-receipt.service.js";
import { PosController } from "./pos.controller.js";

const engineFor = (prisma: PrismaService): PrismaAccountingEngine => new PrismaAccountingEngine(prisma, new PrismaNumberingService());

// The till is a client of the sales and payments services, never a second implementation of them.
@Module({
  imports: [SalesModule, ComplianceModule],
  controllers: [PosController],
  providers: [
    PosReceiptService,
    {
      provide: PosApprovalService,
      useFactory: (prisma: PrismaService, permissions: IPermissionService, audit: IAuditLogger) =>
        new PosApprovalService(prisma, permissions, { hash: (pin) => hash(pin), verify: (stored, pin) => verify(stored, pin) }, audit),
      inject: [PrismaService, PERMISSION_SERVICE, AUDIT_LOGGER],
    },
    { provide: PosSetupService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new PosSetupService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    { provide: PosCatalogService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new PosCatalogService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    { provide: PartyService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new PartyService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    {
      provide: PosSessionService,
      useFactory: (prisma: PrismaService, approvals: PosApprovalService, audit: IAuditLogger) =>
        new PosSessionService(prisma, engineFor(prisma), new AccountMappingService(prisma, audit), approvals, audit),
      inject: [PrismaService, PosApprovalService, AUDIT_LOGGER],
    },
    {
      provide: PosSaleService,
      useFactory: (prisma: PrismaService, invoices: SalesInvoiceService, approvals: PosApprovalService, audit: IAuditLogger) =>
        new PosSaleService(prisma, invoices, new PaymentService(prisma, engineFor(prisma), new AccountMappingService(prisma, audit), audit), approvals),
      inject: [PrismaService, SalesInvoiceService, PosApprovalService, AUDIT_LOGGER],
    },
  ],
})
export class PosModule {}
