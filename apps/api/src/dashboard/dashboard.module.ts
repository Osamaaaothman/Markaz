import { Module } from "@nestjs/common";
import { AccountMappingService, AgingService, DashboardService, GlobalSearchService, type IAuditLogger, type IPermissionService } from "@erp/core";
import { AUDIT_LOGGER, PERMISSION_SERVICE } from "../identity/identity.tokens.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { DashboardController } from "./dashboard.controller.js";
import { SearchController } from "./search.controller.js";

@Module({
  controllers: [DashboardController, SearchController],
  providers: [
    {
      provide: GlobalSearchService,
      useFactory: (prisma: PrismaService, permissions: IPermissionService) => new GlobalSearchService(prisma, permissions),
      inject: [PrismaService, PERMISSION_SERVICE],
    },
    {
      provide: DashboardService,
      useFactory: (prisma: PrismaService, audit: IAuditLogger) => new DashboardService(prisma, new AgingService(prisma, new AccountMappingService(prisma, audit))),
      inject: [PrismaService, AUDIT_LOGGER],
    },
  ],
})
export class DashboardModule {}
