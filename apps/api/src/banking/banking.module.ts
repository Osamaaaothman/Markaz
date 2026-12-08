import { Module } from "@nestjs/common";
import { BankReconciliationService, PrismaAccountingEngine, PrismaNumberingService, type IAuditLogger } from "@erp/core";
import { AUDIT_LOGGER } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { BankingController } from "./banking.controller.js";

@Module({
  controllers: [BankingController],
  providers: [
    {
      provide: BankReconciliationService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) =>
        new BankReconciliationService(prisma, new PrismaAccountingEngine(prisma, new PrismaNumberingService()), audit),
      inject: [PrismaService, AUDIT_LOGGER],
    },
  ],
})
export class BankingModule {}
