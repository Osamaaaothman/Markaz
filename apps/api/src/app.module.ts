import { ImportsModule } from "./imports/imports.module.js";
import { Module } from "@nestjs/common";
import { DocumentsModule } from "./documents/documents.module.js";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import { HealthController } from "./health/health.controller.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { CommonModule } from "./common/common.module.js";
import { IdentityModule } from "./identity/identity.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { AccountingModule } from "./accounting/accounting.module.js";
import { PartiesModule } from "./parties/parties.module.js";
import { InventoryModule } from "./inventory/inventory.module.js";
import { PaymentsModule } from "./payments/payments.module.js";
import { DashboardModule } from "./dashboard/dashboard.module.js";
import { PurchasingModule } from "./purchasing/purchasing.module.js";
import { HrModule } from "./hr/hr.module.js";
import { FixedAssetsModule } from "./fixed-assets/fixed-assets.module.js";
import { SalesModule } from "./sales/sales.module.js";
import { PosModule } from "./pos/pos.module.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { SetupModule } from "./setup/setup.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AttachmentsModule } from "./attachments/attachments.module.js";
import { ComplianceModule } from "./compliance/compliance.module.js";
import { BankingModule } from "./banking/banking.module.js";
import { AiModule } from "./ai/ai.module.js";
import { BotsModule } from "./bots/bots.module.js";
import { AddonsModule } from "./addons/addons.module.js";
import { redactHookUrl } from "./addons/redact-hook-url.js";
import { JwtAuthGuard } from "./auth/jwt-auth.guard.js";
import { PermissionGuard } from "./identity/permission.guard.js";
import { HttpExceptionFilter } from "./common/http-exception.filter.js";

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        // pino-http auto-generates a request id by default — no genReqId override
        // needed; docs/03-MULTI-TENANCY-RULES.md §9 / docs/09 §7 just needs
        // something on every log line, which the default already provides.
        //
        // docs/09-SECURITY-RULES.md §7: never log request bodies of financial
        // endpoints, monetary amounts, or PII. Redaction rules grow alongside the
        // first real financial endpoint that needs them (M2+).
        redact: ["req.headers.authorization", "req.headers.cookie", "req.body.password", "req.body.secrets", "req.body.secret_token", "req.body.document"],
        serializers: {
          req: (req: { url?: string; query?: unknown; params?: unknown }) => {
            if (!req.url?.includes("/v1/hooks/")) return req;
            return { ...req, url: redactHookUrl(req.url), query: undefined, params: undefined };
          },
        },
      },
    }),
    PrismaModule,
    ImportsModule,
    DocumentsModule,
    CommonModule,
    JobsModule,
    IdentityModule,
    AuthModule,
    AccountingModule,
    PartiesModule,
    InventoryModule,
    PurchasingModule,
    HrModule,
    FixedAssetsModule,
    SalesModule,
    PosModule,
    PaymentsModule,
    DashboardModule,
    SetupModule,
    AuditModule,
    AttachmentsModule,
    ComplianceModule,
    AiModule,
    BankingModule,
    BotsModule,
    AddonsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: JwtAuthGuard runs first and populates req.user; PermissionGuard
    // depends on it being set.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
