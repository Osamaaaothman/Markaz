import { Global, Inject, Module, type OnApplicationBootstrap } from "@nestjs/common";
import { writeAddonAlert, type IAuditLogger } from "@erp/core";
import type { Clock } from "@erp/shared";
import { CLOCK } from "../common/tokens.js";
import { AUDIT_LOGGER } from "../identity/identity.tokens.js";
import { workerLogger } from "../jobs/worker-logger.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { createAddonPlatform, type AddonPlatform } from "./addon-platform.js";
import { AddonWebhooksController } from "./addon-webhooks.controller.js";
import { AddonsController } from "./addons.controller.js";
import { ADDON_PLATFORM } from "./addons.tokens.js";
import { AddonGuard } from "./requires-addon.guard.js";

@Global()
@Module({
  controllers: [AddonsController, AddonWebhooksController],
  providers: [
    {
      provide: ADDON_PLATFORM,
      useFactory: (prisma: PrismaService, audit: IAuditLogger, clock: Clock) => createAddonPlatform(prisma, audit, clock),
      inject: [PrismaService, AUDIT_LOGGER, CLOCK],
    },
    AddonGuard,
  ],
  exports: [ADDON_PLATFORM, AddonGuard],
})
export class AddonsModule implements OnApplicationBootstrap {
  constructor(
    @Inject(ADDON_PLATFORM) private readonly platform: AddonPlatform,
    private readonly prisma: PrismaService,
  ) {}

  // A stored licence that no longer verifies disables every add-on; tell the administrators why.
  async onApplicationBootstrap(): Promise<void> {
    try {
      const license = await this.platform.entitlements.summary();
      if (license.status !== "INVALID") return;
      workerLogger.warn({ reason: license.reason }, "addons.license_invalid");
      for (const company of await this.prisma.company.findMany({ select: { id: true } })) {
        await writeAddonAlert(this.prisma, { companyId: company.id, kind: "LICENSE_INVALID", addonKey: null, correlationId: "startup" });
      }
    } catch (error) {
      // Add-ons never stop the accounting system from starting.
      workerLogger.error({ err: error instanceof Error ? error.message : String(error) }, "addons.license_check_failed");
    }
  }
}
