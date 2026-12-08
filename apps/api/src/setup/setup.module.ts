import { Module } from "@nestjs/common";
import { AccountMappingService, ChartOfAccountsService, MappingSuggestionService, SetupStatusService, type IAuditLogger } from "@erp/core";
import { AUDIT_LOGGER } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SetupController } from "./setup.controller.js";
import { CompanySettingsService } from "@erp/core";
import { CompanySettingsController } from "./company-settings.controller.js";
import { NumberFormatService } from "@erp/core";
import { NumberFormatsController } from "./number-formats.controller.js";

@Module({
  controllers: [SetupController, CompanySettingsController, NumberFormatsController],
  providers: [
    { provide: NumberFormatService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new NumberFormatService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    { provide: CompanySettingsService, useFactory: (prisma: PrismaService, audit: IAuditLogger) => new CompanySettingsService(prisma, audit), inject: [PrismaService, AUDIT_LOGGER] },
    { provide: SetupStatusService, useFactory: (prisma: PrismaService) => new SetupStatusService(prisma), inject: [PrismaService] },
    {
      provide: MappingSuggestionService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new MappingSuggestionService(prisma, new AccountMappingService(prisma, audit), new ChartOfAccountsService(prisma, audit)),
      inject: [PrismaService, AUDIT_LOGGER],
    },
  ],
})
export class SetupModule {}
