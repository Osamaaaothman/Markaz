// Generic add-on administration. Nothing here knows a vendor; secrets are write-only.
import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query } from "@nestjs/common";
import type { IAuditLogger, IPermissionService } from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { AUDIT_LOGGER, PERMISSION_SERVICE } from "../identity/identity.tokens.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { RequiresAddon } from "./requires-addon.guard.js";
import { mapAddonErrors } from "./addon-errors.js";
import type { AddonPlatform } from "./addon-platform.js";
import { ADDON_PLATFORM } from "./addons.tokens.js";
import { CreateAddonConnectionDto, EnvironmentDto, InstallLicenseDto, ManualCheckDto, SetSecretsDto, UpdateAddonConnectionDto } from "./addons.dto.js";

@Controller("v1/addons")
export class AddonsController {
  constructor(
    @Inject(ADDON_PLATFORM) private readonly platform: AddonPlatform,
    @Inject(AUDIT_LOGGER) private readonly audit: IAuditLogger,
    @Inject(PERMISSION_SERVICE) private readonly permissions: IPermissionService,
  ) {}

  @Get("catalog")
  @RequirePermission("addon", "read")
  async catalog(@CurrentUser() actor: CurrentUserPayload) {
    const [license, connections] = await Promise.all([this.platform.entitlements.summary(), this.platform.connections.list(actor.companyId)]);
    const encryptionReady = Buffer.from(process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY ?? "", "base64").length === 32;
    return {
      license: { status: license.status, reason: license.reason, customer: license.customer },
      platform: { webhooksAvailable: this.platform.publicApiUrl !== null, encryptionReady },
      addons: this.platform.registry.list().map(({ manifest }) => {
        const entitlement = license.addons.find((item) => item.key === manifest.entitlementKey) ?? license.addons.find((item) => item.key === "*");
        return {
          key: manifest.key,
          environments: manifest.environments,
          capabilities: manifest.capabilities,
          nameKey: manifest.nameKey,
          descriptionKey: manifest.descriptionKey,
          vendor: manifest.vendor,
          credentialFields: manifest.credentialFields,
          configFields: manifest.configFields,
          webhookSupported: Boolean(manifest.inbound?.webhook),
          pollingSupported: Boolean(manifest.inbound),
          requiredMappings: manifest.requiredMappings,
          state: entitlement?.state ?? "NOT_ENTITLED",
          validUntil: entitlement?.validUntil ?? null,
          connections: connections.filter((connection) => connection.addonKey === manifest.key && connection.status !== "DISCONNECTED"),
        };
      }),
    };
  }

  private async requireSandboxConnection(actor: CurrentUserPayload, id: string) {
    const row = await this.platform.connections.require(actor.companyId, id);
    if (row.addonKey !== "moyasar" || row.environment !== "SANDBOX" || row.status === "DISCONNECTED") throw new NotFoundException();
    return row;
  }
  @Get("connections/:id/invoices/:invoiceId/link")
  @RequiresAddon("moyasar")
  @RequirePermission("sales_invoice", "read")
  currentLink(@Param("id") id: string, @Param("invoiceId") invoiceId: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAddonErrors(this.requireSandboxConnection(actor, id).then(async (row) => ({ link: await this.platform.gatewayLinks.current(row, invoiceId) })));
  }
  @Post("connections/:id/invoices/:invoiceId/link")
  @RequiresAddon("moyasar")
  @RequirePermission("sales_invoice", "create")
  createLink(@Param("id") id: string, @Param("invoiceId") invoiceId: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.requireSandboxConnection(actor, id).then((row) => this.platform.gatewayLinks.create(row, invoiceId, actor.id, correlationId)));
  }
  @Delete("connections/:id/invoices/:invoiceId/link/:linkId")
  @RequiresAddon("moyasar")
  @RequirePermission("sales_invoice", "create")
  cancelLink(
    @Param("id") id: string,
    @Param("invoiceId") invoiceId: string,
    @Param("linkId") linkId: string,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ) {
    return mapAddonErrors(this.requireSandboxConnection(actor, id).then((row) => this.platform.gatewayLinks.cancel(row, invoiceId, linkId, correlationId)));
  }
  @Put("license")
  @RequirePermission("addon", "manage")
  async installLicense(@Body() dto: InstallLicenseDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapAddonErrors(this.platform.entitlements.install(dto.document));
    await this.audit.log({ actorId: actor.id, action: "license.installed", entityType: "license", entityId: "singleton", correlationId });
    return this.platform.entitlements.summary();
  }

  @Post("connections")
  @RequirePermission("addon", "manage")
  create(@Body() dto: CreateAddonConnectionDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    const { label, inboundMode, ...rest } = dto;
    return mapAddonErrors(
      this.platform.connections.create(
        actor,
        { ...rest, ...(label !== undefined ? { label } : {}), ...(inboundMode !== undefined ? { inboundMode } : {}) },
        correlationId,
      ),
    );
  }

  @Patch("connections/:id")
  @RequirePermission("addon", "manage")
  update(@Param("id") id: string, @Body() dto: UpdateAddonConnectionDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.updateSettings(actor, id, dto, correlationId));
  }

  @Put("connections/:id/secrets")
  @RequirePermission("addon", "manage")
  setSecrets(@Param("id") id: string, @Body() dto: SetSecretsDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.setSecrets(actor, id, dto.environment, dto.secrets, correlationId));
  }

  @Post("connections/:id/test")
  @HttpCode(200)
  @RequirePermission("addon", "manage")
  test(@Param("id") id: string, @Body() dto: EnvironmentDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.test(actor, id, dto.environment, correlationId));
  }

  // The URL contains a secret token, so only managers may read it.
  @Get("connections/:id/webhook-url")
  @RequirePermission("addon", "manage")
  async webhookUrl(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    const row = await mapAddonErrors(this.platform.connections.require(actor.companyId, id));
    return { url: this.platform.connections.webhookUrl(row) };
  }

  @Post("connections/:id/webhook-token")
  @HttpCode(200)
  @RequirePermission("addon", "manage")
  rotateWebhookToken(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.rotateWebhookToken(actor, id, correlationId));
  }

  @Get("connections/:id/activity")
  @RequirePermission("addon", "read")
  activity(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAddonErrors(this.platform.inbound.activity(actor.companyId, id));
  }

  @Post("connections/:id/sync")
  @HttpCode(202)
  @RequirePermission("addon", "manage")
  async sync(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await mapAddonErrors(this.platform.connections.runSyncNow(actor, id, correlationId));
    return { queued: true };
  }

  @Get("connections/:id/go-live")
  @RequirePermission("addon", "read")
  checklist(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAddonErrors(this.platform.connections.goLiveChecklist(actor.companyId, id));
  }

  @Put("connections/:id/go-live/checks")
  @RequirePermission("addon", "manage")
  confirm(@Param("id") id: string, @Body() dto: ManualCheckDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.confirmManualCheck(actor, id, dto.key, dto.confirmed, correlationId));
  }

  @Post("connections/:id/go-live")
  @HttpCode(200)
  @RequirePermission("addon", "manage")
  goLive(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.goLive(actor, id, correlationId));
  }

  @Post("connections/:id/sandbox")
  @HttpCode(200)
  @RequirePermission("addon", "manage")
  sandbox(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.switchToSandbox(actor, id, correlationId));
  }

  @Delete("connections/:id")
  @HttpCode(204)
  @RequirePermission("addon", "manage")
  disconnect(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAddonErrors(this.platform.connections.disconnect(actor, id, correlationId));
  }

  @Get("external-links")
  @RequirePermission("addon", "read")
  async externalLinks(@Query("entityType") entityType: unknown, @Query("entityId") entityId: unknown, @CurrentUser() actor: CurrentUserPayload) {
    if (typeof entityType !== "string" || typeof entityId !== "string" || !entityType || !entityId) throw new NotFoundException();
    // Add-on access does not imply permission to see the linked business record.
    if (entityType !== "party" && entityType !== "payment" && entityType !== "sales_invoice") throw new NotFoundException();
    if (!(await this.permissions.can(actor.id, "read", entityType, actor.companyId))) throw new NotFoundException();
    const links = await this.platform.links.forEntity(actor.companyId, entityType, entityId);
    return links.map((link) => ({
      id: link.id,
      addonKey: link.addonKey,
      environment: link.environment,
      externalType: link.externalType,
      externalId: link.externalId,
      externalUrl: link.externalUrl,
      status: link.status,
    }));
  }
}
