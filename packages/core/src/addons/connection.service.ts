// Add-on connections: secrets, testing, health and the go-live switch. Every query is scoped by companyId;
// secrets are never returned, logged or audited.
import { randomBytes } from "node:crypto";
import type { IntegrationConnection, Prisma, PrismaClient } from "@erp/db";
import type { AdapterContext, ConnectionTestResult, CredentialFieldSpec, Environment, IntegrationLogger } from "@erp/integrations-contract";
import { newId, type Clock } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";
import { AddonError } from "./addon-error.js";
import type { AddonRegistry, RegisteredAddon } from "./addon-registry.js";
import { writeAddonAlert } from "./addon-alerts.js";
import type { EntitlementService } from "./entitlement.service.js";
import type { SecretVault } from "./secret-vault.js";

export const DEGRADED_AFTER_FAILURES = 5;
const TEST_TIMEOUT_MS = 5_000;

export type InboundMode = "WEBHOOK_AND_POLLING" | "POLLING_ONLY";

export interface Actor {
  readonly id: string;
  readonly companyId: string;
}

export interface PlatformOptions {
  // Public HTTPS address of this API, or null for a deployment vendors cannot reach.
  readonly publicApiUrl: string | null;
  readonly logger: IntegrationLogger;
}

export interface GoLiveCheck {
  readonly key: string;
  readonly kind: "automatic" | "manual";
  readonly labelKey: string;
  readonly passed: boolean;
}

export interface SecretFieldState {
  readonly key: string;
  readonly set: boolean;
  // Identifiers only; secrets show at most their last four characters.
  readonly hint: string | null;
}

export interface ConnectionView {
  readonly id: string;
  readonly addonKey: string;
  readonly label: string;
  readonly environment: Environment;
  readonly status: string;
  readonly inboundMode: InboundMode;
  readonly config: Record<string, unknown>;
  readonly secrets: Record<Environment, readonly SecretFieldState[]>;
  readonly secretsUnreadable: boolean;
  readonly testedAt: Record<Environment, string | null>;
  readonly lastSuccessAt: string | null;
  readonly lastErrorAt: string | null;
  readonly lastErrorCode: string | null;
  readonly wentLiveAt: string | null;
  readonly version: number;
}

type Secrets = Record<string, string>;

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
const ciphertextColumn = (environment: Environment) =>
  environment === "PRODUCTION" ? "productionSecretsCiphertext" : "sandboxSecretsCiphertext";

function checkFields(fields: readonly CredentialFieldSpec[], values: Readonly<Record<string, string>>, requireAll: boolean): void {
  const known = new Map(fields.map((field) => [field.key, field]));
  const bad = Object.entries(values)
    .filter(([key, value]) => {
      const field = known.get(key);
      if (!field || typeof value !== "string" || value.length > 4096) return true;
      if (value === "") return false;
      if (field.options && !field.options.some((option) => option.value === value)) return true;
      return field.pattern !== undefined && !new RegExp(field.pattern).test(value);
    })
    .map(([key]) => key);
  if (requireAll) bad.push(...fields.filter((field) => field.required && !values[field.key]).map((field) => field.key));
  if (bad.length > 0) throw new AddonError("INVALID_FIELDS", `invalid or missing fields: ${bad.join(", ")}`);
}

export class ConnectionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
    private readonly registry: AddonRegistry,
    private readonly vault: SecretVault,
    private readonly entitlements: EntitlementService,
    private readonly clock: Clock,
    private readonly options: PlatformOptions,
  ) {}

  private secretsContext(connectionId: string, environment: Environment): string {
    return `connection:${connectionId}:${environment}`;
  }

  readSecrets(row: IntegrationConnection, environment: Environment): Secrets {
    const packed = row[ciphertextColumn(environment)];
    if (!packed) return {};
    return JSON.parse(this.vault.open(packed, this.secretsContext(row.id, environment))) as Secrets;
  }

  private sealSecrets(connectionId: string, environment: Environment, secrets: Secrets) {
    return this.vault.seal(JSON.stringify(secrets), this.secretsContext(connectionId, environment));
  }

  webhookUrl(row: IntegrationConnection): string | null {
    const base = this.options.publicApiUrl;
    if (!base || !this.registry.find(row.addonKey)?.manifest.inbound?.webhook) return null;
    return `${base.replace(/\/$/, "")}/v1/hooks/${row.addonKey}/${row.id}/${row.webhookToken}`;
  }

  adapterContext(row: IntegrationConnection, correlationId: string, environment = row.environment as Environment): AdapterContext {
    return {
      connectionId: row.id,
      environment,
      secrets: this.readSecrets(row, environment),
      config: row.config as Record<string, unknown>,
      webhookUrl: row.inboundMode === "POLLING_ONLY" ? null : this.webhookUrl(row),
      correlationId,
      clock: this.clock,
      logger: this.options.logger,
      signal: AbortSignal.timeout(30_000),
    };
  }

  async require(companyId: string, id: string): Promise<IntegrationConnection> {
    const row = await this.prisma.integrationConnection.findFirst({ where: { id, companyId } });
    if (!row) throw new AddonError("CONNECTION_NOT_FOUND", "connection not found");
    return row;
  }

  // A connection that may be changed or used: it exists, is not disconnected and its add-on is licensed.
  private async requireLive(companyId: string, id: string): Promise<{ row: IntegrationConnection; addon: RegisteredAddon }> {
    const row = await this.require(companyId, id);
    if (row.status === "DISCONNECTED") throw new AddonError("CONNECTION_DISCONNECTED", "connection is disconnected");
    const addon = this.registry.get(row.addonKey);
    await this.entitlements.requireUsable(addon.manifest.entitlementKey);
    return { row, addon };
  }

  view(row: IntegrationConnection): ConnectionView {
    const fields = this.registry.find(row.addonKey)?.manifest.credentialFields ?? [];
    let unreadable = false;
    const states = (environment: Environment): SecretFieldState[] => {
      let values: Secrets = {};
      try {
        values = this.readSecrets(row, environment);
      } catch (error) {
        if (!(error instanceof AddonError)) throw error;
        unreadable = true;
      }
      return fields.map((field) => {
        const value = values[field.key];
        const hint = !value ? null : field.kind !== "secret" ? value : value.length >= 8 ? value.slice(-4) : null;
        return { key: field.key, set: Boolean(value), hint };
      });
    };
    const secrets = { SANDBOX: states("SANDBOX"), PRODUCTION: states("PRODUCTION") };
    return {
      id: row.id,
      addonKey: row.addonKey,
      label: row.label,
      environment: row.environment as Environment,
      status: row.status,
      inboundMode: row.inboundMode as InboundMode,
      config: row.config as Record<string, unknown>,
      secrets,
      secretsUnreadable: unreadable,
      testedAt: { SANDBOX: iso(row.sandboxTestedAt), PRODUCTION: iso(row.productionTestedAt) },
      lastSuccessAt: iso(row.lastSuccessAt),
      lastErrorAt: iso(row.lastErrorAt),
      lastErrorCode: row.lastErrorCode,
      wentLiveAt: iso(row.wentLiveAt),
      version: row.version,
    };
  }

  async list(companyId: string): Promise<ConnectionView[]> {
    const rows = await this.prisma.integrationConnection.findMany({ where: { companyId }, orderBy: { createdAt: "asc" } });
    return rows.map((row) => this.view(row));
  }

  private checkSecrets(addon: RegisteredAddon, secrets: Secrets, environment: Environment): void {
    if(!addon.manifest.environments.includes(environment))throw new AddonError("KEY_ENVIRONMENT_MISMATCH","Unsupported environment");
    checkFields(addon.manifest.credentialFields, secrets, true);
    const mismatched = addon.manifest.mismatchedSecrets?.(secrets, environment) ?? [];
    if (mismatched.length > 0) {
      throw new AddonError("KEY_ENVIRONMENT_MISMATCH", `keys do not belong to ${environment}: ${mismatched.join(", ")}`);
    }
  }

  private parseConfig(addon: RegisteredAddon, config: Record<string, unknown>): Prisma.InputJsonValue {
    const parsed = addon.manifest.configSchema.safeParse(config);
    if (!parsed.success) throw new AddonError("INVALID_FIELDS", "invalid configuration");
    return parsed.data as Prisma.InputJsonValue;
  }

  private async record(actor: Actor, action: string, id: string, correlationId: string, after?: Record<string, unknown>): Promise<void> {
    await this.audit.log({
      actorId: actor.id,
      action,
      entityType: "integration_connection",
      entityId: id,
      correlationId,
      ...(after ? { after } : {}),
    });
  }

  // Always starts in sandbox.
  async create(
    actor: Actor,
    input: { addonKey: string; label?: string; config: Record<string, unknown>; secrets: Secrets; inboundMode?: InboundMode; acceptDataSharing: boolean },
    correlationId: string,
  ): Promise<ConnectionView> {
    const addon = this.registry.get(input.addonKey);
    await this.entitlements.requireUsable(addon.manifest.entitlementKey);
    if (!input.acceptDataSharing) throw new AddonError("DATA_SHARING_NOT_ACCEPTED", "data sharing was not accepted");
    this.checkSecrets(addon, input.secrets, "SANDBOX");
    const config = this.parseConfig(addon, input.config);
    // One-connection add-ons share a fixed label, so the unique key also stops a concurrent second one.
    const label = addon.manifest.allowMultipleConnections ? input.label?.trim() || "default" : "default";
    const existing = await this.prisma.integrationConnection.findFirst({
      where: { companyId: actor.companyId, addonKey: input.addonKey, label },
    });
    if (existing && existing.status !== "DISCONNECTED") throw new AddonError("CONNECTION_EXISTS", "already connected");

    const id = existing?.id ?? newId();
    const now = this.clock.now();
    const data = {
      environment: "SANDBOX",
      status: "DRAFT",
      inboundMode: input.inboundMode ?? (this.options.publicApiUrl ? "WEBHOOK_AND_POLLING" : "POLLING_ONLY"),
      config,
      sandboxSecretsCiphertext: this.sealSecrets(id, "SANDBOX", input.secrets),
      productionSecretsCiphertext: null,
      sandboxTestedAt: null,
      productionTestedAt: null,
      sandboxRunAt: null,
      webhookToken: randomBytes(24).toString("base64url"),
      webhookVerifiedAt: null,
      pollCursor: null,
      nextPollAt: null,
      consecutiveFailures: 0,
      lastErrorCode: null,
      manualChecks: {},
      wentLiveAt: null,
      wentLiveBy: null,
      dataSharingAcceptedAt: now,
      dataSharingAcceptedBy: actor.id,
      updatedBy: actor.id,
    };
    let row: IntegrationConnection;
    try {
      row = existing
        ? await this.prisma.integrationConnection.update({ where: { id, companyId: actor.companyId }, data })
        : await this.prisma.integrationConnection.create({
            data: { ...data, id, companyId: actor.companyId, addonKey: input.addonKey, label, createdBy: actor.id },
          });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") throw new AddonError("CONNECTION_EXISTS", "already connected");
      throw error;
    }
    await this.record(actor, "integration_connection.created", id, correlationId, { addonKey: input.addonKey, environment: "SANDBOX" });
    return this.view(row);
  }

  private async save(actor: Actor, row: IntegrationConnection, data: Prisma.IntegrationConnectionUpdateManyMutationInput, expectedVersion = row.version): Promise<IntegrationConnection> {
    const { count } = await this.prisma.integrationConnection.updateMany({
      where: { id: row.id, companyId: actor.companyId, version: expectedVersion },
      data: { ...data, updatedBy: actor.id, version: { increment: 1 } },
    });
    if (count !== 1) throw new AddonError("VERSION_CONFLICT", "the connection changed, reload and try again");
    return this.require(actor.companyId, row.id);
  }

  async updateSettings(actor: Actor, id: string, input: { config: Record<string, unknown>; inboundMode: InboundMode; version: number }, correlationId: string) {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    const saved = await this.save(actor, row, { config: this.parseConfig(addon, input.config), inboundMode: input.inboundMode }, input.version);
    await this.record(actor, "integration_connection.updated", id, correlationId, { inboundMode: input.inboundMode });
    return this.view(saved);
  }

  // Blank fields keep their stored value; changed keys must be tested again.
  async setSecrets(actor: Actor, id: string, environment: Environment, changes: Secrets, correlationId: string) {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    const filled = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== ""));
    // Without the old key, a full re-entry still works.
    let current: Secrets = {};
    try {
      current = this.readSecrets(row, environment);
    } catch (error) {
      if (!(error instanceof AddonError) || error.code !== "SECRETS_UNREADABLE") throw error;
    }
    const next = { ...current, ...filled };
    this.checkSecrets(addon, next, environment);
    const saved = await this.save(actor, row, {
      [ciphertextColumn(environment)]: this.sealSecrets(id, environment, next),
      ...(environment === "PRODUCTION" ? { productionTestedAt: null } : { sandboxTestedAt: null }),
    });
    await this.record(actor, "integration_connection.secret_rotated", id, correlationId, { environment, fields: Object.keys(filled) });
    return this.view(saved);
  }

  private async runTest(addon: RegisteredAddon, row: IntegrationConnection, environment: Environment, correlationId: string): Promise<ConnectionTestResult> {
    const ctx = { ...this.adapterContext(row, correlationId, environment), signal: AbortSignal.timeout(TEST_TIMEOUT_MS) };
    this.checkSecrets(addon, { ...ctx.secrets }, environment);
    try {
      return await addon.adapter.testConnection(ctx);
    } catch {
      return { ok: false, code: "VENDOR_DOWN" };
    }
  }

  async test(actor: Actor, id: string, environment: Environment, correlationId: string): Promise<ConnectionTestResult> {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    const result = await this.runTest(addon, row, environment, correlationId);
    const now = this.clock.now();
    if (result.ok) {
      const activates = environment === row.environment;
      await this.save(actor, row, {
        ...(environment === "PRODUCTION" ? { productionTestedAt: now } : { sandboxTestedAt: now }),
        ...(activates ? { status: "ACTIVE", lastSuccessAt: now, consecutiveFailures: 0, lastErrorCode: null, nextPollAt: addon.manifest.inbound ? now : null } : {}),
      });
    } else if (environment === row.environment) {
      await this.recordFailure(row, result.code, correlationId);
    }
    return result;
  }

  async rotateWebhookToken(actor: Actor, id: string, correlationId: string) {
    const { row } = await this.requireLive(actor.companyId, id);
    const saved = await this.save(actor, row, { webhookToken: randomBytes(24).toString("base64url"), webhookVerifiedAt: null });
    await this.record(actor, "integration_connection.webhook_token_rotated", id, correlationId);
    return this.view(saved);
  }

  // History stays; keys are erased.
  async disconnect(actor: Actor, id: string, correlationId: string): Promise<void> {
    const row = await this.require(actor.companyId, id);
    await this.save(actor, row, { status: "DISCONNECTED", label: "disconnected-" + row.id, sandboxSecretsCiphertext: null, productionSecretsCiphertext: null, nextPollAt: null });
    await this.record(actor, "integration_connection.disconnected", id, correlationId);
  }

  async runSyncNow(actor: Actor, id: string, correlationId: string): Promise<void> {
    const { row } = await this.requireLive(actor.companyId, id);
    await this.save(actor, row, { nextPollAt: this.clock.now() });
    await this.record(actor, "integration_connection.sync_requested", id, correlationId);
  }

  async recordSuccess(row: IntegrationConnection, correlationId: string): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const where = { id: row.id, companyId: row.companyId };
      const recovered = await tx.integrationConnection.updateMany({ where: { ...where, status: "DEGRADED" }, data: { status: "ACTIVE" } });
      await tx.integrationConnection.updateMany({
        where,
        data: { lastSuccessAt: now, consecutiveFailures: 0, lastErrorCode: null, ...(row.environment === "SANDBOX" ? { sandboxRunAt: now } : {}) },
      });
      if (recovered.count === 1) await writeAddonAlert(tx, { companyId: row.companyId, kind: "RECOVERED", addonKey: row.addonKey, correlationId });
    });
  }

  // The conditional update makes the DEGRADED alert fire exactly once.
  async recordFailure(row: IntegrationConnection, code: string, correlationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const where = { id: row.id, companyId: row.companyId };
      await tx.integrationConnection.updateMany({
        where,
        data: { lastErrorAt: this.clock.now(), lastErrorCode: code, consecutiveFailures: { increment: 1 } },
      });
      const degraded = await tx.integrationConnection.updateMany({
        where: { ...where, status: "ACTIVE", consecutiveFailures: { gte: DEGRADED_AFTER_FAILURES } },
        data: { status: "DEGRADED" },
      });
      if (degraded.count === 1) await writeAddonAlert(tx, { companyId: row.companyId, kind: "DEGRADED", addonKey: row.addonKey, correlationId });
    });
  }

  async goLiveChecklist(companyId: string, id: string): Promise<GoLiveCheck[]> {
    const row = await this.require(companyId, id);
    const { manifest } = this.registry.get(row.addonKey);
    const automatic = (key: string, passed: boolean): GoLiveCheck => ({ key, kind: "automatic", labelKey: `goLive.auto.${key}`, passed });

    let liveKeys = false;
    try {
      const secrets = this.readSecrets(row, "PRODUCTION");
      liveKeys =
        manifest.credentialFields.every((field) => !field.required || Boolean(secrets[field.key])) &&
        (manifest.mismatchedSecrets?.(secrets, "PRODUCTION") ?? []).length === 0;
    } catch (error) {
      if (!(error instanceof AddonError)) throw error;
    }
    const mapped = manifest.requiredMappings.length
      ? await this.prisma.accountMapping.count({ where: { companyId, key: { in: [...manifest.requiredMappings] } } })
      : 0;
    const confirmed = row.manualChecks as Record<string, unknown>;

    return [
      automatic("entitled", await this.entitlements.isEnabled(companyId, manifest.entitlementKey)),
      automatic("liveKeys", liveKeys),
      automatic("liveTest", row.productionTestedAt !== null),
      automatic("mappings", mapped === manifest.requiredMappings.length),
      automatic("sandboxRun", (manifest.inbound ? row.sandboxRunAt : row.sandboxTestedAt) !== null),
      ...manifest.manualGoLiveChecks.map((check): GoLiveCheck => ({ key: check.key, kind: "manual", labelKey: check.labelKey, passed: check.key in confirmed })),
    ];
  }

  async confirmManualCheck(actor: Actor, id: string, key: string, confirmed: boolean, correlationId: string): Promise<GoLiveCheck[]> {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    if (!addon.manifest.manualGoLiveChecks.some((check) => check.key === key)) throw new AddonError("INVALID_FIELDS", "unknown check");
    const checks = { ...(row.manualChecks as Record<string, Prisma.InputJsonValue>) };
    if (confirmed) checks[key] = { by: actor.id, at: this.clock.now().toISOString() };
    else delete checks[key];
    await this.save(actor, row, { manualChecks: checks });
    await this.record(actor, "integration_connection.go_live_check", id, correlationId, { key, confirmed });
    return this.goLiveChecklist(actor.companyId, id);
  }

  async goLive(actor: Actor, id: string, correlationId: string): Promise<ConnectionView> {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    if(!addon.manifest.environments.includes("PRODUCTION"))throw new AddonError("GO_LIVE_BLOCKED","Unsupported environment");
    const failing = (await this.goLiveChecklist(actor.companyId, id)).filter((check) => !check.passed).map((check) => check.key);
    if (failing.length === 0 && !(await this.runTest(addon, row, "PRODUCTION", correlationId)).ok) failing.push("liveTest");
    if (failing.length > 0) throw new AddonError("GO_LIVE_BLOCKED", `checks not passed: ${failing.join(", ")}`);
    const now = this.clock.now();
    const saved = await this.save(actor, row, {
      environment: "PRODUCTION",
      status: "ACTIVE",
      wentLiveAt: now,
      wentLiveBy: actor.id,
      // Cursors belong to one environment.
      pollCursor: null,
      nextPollAt: addon.manifest.inbound ? now : null,
      consecutiveFailures: 0,
    });
    await this.record(actor, "integration_connection.went_live", id, correlationId, { manualChecks: row.manualChecks as Record<string, unknown> });
    return this.view(saved);
  }

  async switchToSandbox(actor: Actor, id: string, correlationId: string): Promise<ConnectionView> {
    const { row, addon } = await this.requireLive(actor.companyId, id);
    const saved = await this.save(actor, row, { environment: "SANDBOX", pollCursor: null, nextPollAt: addon.manifest.inbound ? this.clock.now() : null });
    await this.record(actor, "integration_connection.switched_to_sandbox", id, correlationId);
    return this.view(saved);
  }
}
