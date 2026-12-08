import { Module } from "@nestjs/common";
import {
  AccountMappingService,
  AgingService,
  CashExpenseService,
  CostCenterService,
  PartyStatementService,
  PaymentService,
  PrismaAccountingEngine,
  PrismaNumberingService,
  type IAccountingEngine,
  type IAuditLogger,
} from "@erp/core";
import { AUDIT_LOGGER } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { PaymentsController } from "./payments.controller.js";
import { CashExpensesController } from "./cash-expenses.controller.js";
import { CostCentersController } from "./cost-centers.controller.js";
import { ReceivablesExportService, ReceivablesReportsController } from "./receivables-reports.controller.js";
import { AttachmentsModule } from "../attachments/attachments.module.js";

const PAYMENTS_NUMBERING = Symbol("INumberingService (payments)");
const PAYMENTS_ENGINE = Symbol("IAccountingEngine (payments)");

// Same shape as the other document modules: a module-local engine over PrismaService.
@Module({
  imports: [AttachmentsModule],
  controllers: [PaymentsController, CashExpensesController, CostCentersController, ReceivablesReportsController],
  providers: [
    { provide: CostCenterService, useFactory: (prisma: PrismaService) => new CostCenterService(prisma), inject: [PrismaService] },
    { provide: PAYMENTS_NUMBERING, useFactory: () => new PrismaNumberingService() },
    {
      provide: PAYMENTS_ENGINE,
      useFactory: (prisma: PrismaService, numbering: PrismaNumberingService) => new PrismaAccountingEngine(prisma, numbering),
      inject: [PrismaService, PAYMENTS_NUMBERING],
    },
    {
      provide: PaymentService,
      useFactory: (prisma: PrismaService, engine: IAccountingEngine, audit: IAuditLogger) =>
        new PaymentService(prisma, engine, new AccountMappingService(prisma, audit), audit),
      inject: [PrismaService, PAYMENTS_ENGINE, AUDIT_LOGGER],
    },
    {
      provide: CashExpenseService,
      useFactory: (prisma: PrismaService, engine: IAccountingEngine, audit: IAuditLogger) => new CashExpenseService(prisma, engine, new AccountMappingService(prisma, audit), audit),
      inject: [PrismaService, PAYMENTS_ENGINE, AUDIT_LOGGER],
    },
    {
      provide: AgingService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new AgingService(prisma, new AccountMappingService(prisma, audit)),
      inject: [PrismaService, AUDIT_LOGGER],
    },
    { provide: PartyStatementService, useFactory: (prisma: PrismaService) => new PartyStatementService(prisma), inject: [PrismaService] },
    ReceivablesExportService,
  ],
})
export class PaymentsModule {}
