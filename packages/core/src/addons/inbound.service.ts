// Vendor -> ERP: the idempotent webhook inbox and the polling reconcile. Both feed the same commands to the
// same handlers. Handlers must be idempotent and re-read money facts from the vendor.
import { createHash, timingSafeEqual } from "node:crypto";
import type { IntegrationConnection, PrismaClient } from "@erp/db";
import { IntegrationError, type AdapterContext, type CapabilityKey, type InboundCommand, type RawWebhookRequest } from "@erp/integrations-contract";
import { newId, type Clock } from "@erp/shared";
import { writeOutboxMessage } from "../outbox/outbox-writer.js";
import { AddonError } from "./addon-error.js";
import { ADDON_WEBHOOK_TOPIC, writeAddonAlert } from "./addon-alerts.js";
import type { AddonRegistry, RegisteredAddon } from "./addon-registry.js";
import type { ConnectionService } from "./connection.service.js";
import type { EntitlementService } from "./entitlement.service.js";
import type { ExternalLinkService } from "./external-link.service.js";
import type { SecretVault } from "./secret-vault.js";

export const SIGNATURE_ALERT_THRESHOLD = 20; // rejected requests per hour per connection
export const PAYLOAD_RETENTION_DAYS = 90;
const MAX_PAGES_PER_RUN = 50;
const HOUR_MS = 60 * 60 * 1000;

export interface InboundHandlerInput {
  readonly connection: IntegrationConnection;
  readonly addon: RegisteredAddon;
  readonly context: AdapterContext;
  readonly links: ExternalLinkService;
}

export type InboundHandler = (input: InboundHandlerInput, command: InboundCommand) => Promise<void>;

// Application services register what a capability's commands mean (e.g. "a payment changed").
export class InboundHandlers {
  private readonly byCapability = new Map<CapabilityKey, InboundHandler>();

  register(capability: CapabilityKey, handler: InboundHandler): this {
    this.byCapability.set(capability, handler);
    return this;
  }

  for(capabilities: readonly CapabilityKey[]): InboundHandler[] {
    return capabilities.flatMap((capability) => this.byCapability.get(capability) ?? []);
  }
}

export type ReceiveResult = "ACCEPTED" | "DUPLICATE" | "REJECTED";

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
const sameText = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
const payloadContext = (eventId: string): string => `webhook:${eventId}`;
const errorCode = (error: unknown): string =>
  error instanceof IntegrationError || error instanceof AddonError ? error.code : "HANDLER_FAILED";

export class InboundService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly registry: AddonRegistry,
    private readonly vault: SecretVault,
    private readonly entitlements: EntitlementService,
    private readonly connections: ConnectionService,
    private readonly links: ExternalLinkService,
    private readonly handlers: InboundHandlers,
    private readonly clock: Clock,
  ) {}

  // The one lookup not scoped by company: the request carries no session. The connection id plus its
  // secret URL token identify the company.
  private async publicConnection(addonKey: string, connectionId: string, token: string) {
    const row = await this.prisma.integrationConnection.findFirst({ where: { id: connectionId, addonKey } });
    const addon = this.registry.find(addonKey);
    if (!row || !addon?.adapter.inbound?.webhook || row.status === "DISCONNECTED" || row.inboundMode === "POLLING_ONLY" || !sameText(row.webhookToken, token)) {
      throw new AddonError("CONNECTION_NOT_FOUND", "not found");
    }
    await this.entitlements.requireUsable(addon.manifest.entitlementKey);
    return { row, addon, webhook: addon.adapter.inbound.webhook };
  }

  // GET handshake (Meta). Returns the text to echo, or null to refuse.
  async challenge(addonKey: string, connectionId: string, token: string, query: Record<string, string | undefined>): Promise<string | null> {
    const { row, webhook } = await this.publicConnection(addonKey, connectionId, token);
    return webhook.challenge?.(this.connections.adapterContext(row, `hook:${newId()}`), query) ?? null;
  }

  // Stores the event once and queues it through the outbox, in one transaction. No vendor call, no Redis.
  async receive(addonKey: string, connectionId: string, token: string, request: RawWebhookRequest): Promise<ReceiveResult> {
    const { row, webhook } = await this.publicConnection(addonKey, connectionId, token);
    const correlationId = `hook:${newId()}`;
    const bodySha256 = sha256(request.rawBody);
    const base = { id: newId(), companyId: row.companyId, connectionId: row.id, addonKey, environment: row.environment, bodySha256 };

    if (!webhook.verify(this.connections.adapterContext(row, correlationId), request).ok) {
      // Its own id, so a forged request can never make the real event look like a duplicate.
      await this.prisma.integrationWebhookEvent.create({
        data: { ...base, externalEventId: `rejected:${base.id}`, signatureValid: false, status: "REJECTED", errorCode: "BAD_SIGNATURE" },
      });
      await this.alertOnRejections(row, correlationId);
      return "REJECTED";
    }

    let externalEventId = `body:${bodySha256}`;
    let eventType: string | null = null;
    try {
      const parsed = webhook.parse(request);
      externalEventId = parsed.externalEventId ?? externalEventId;
      eventType = parsed.eventType;
    } catch {
      // Kept for diagnosis; processing will mark it failed.
    }
    const payload = this.vault.seal(
      JSON.stringify({ headers: request.headers, query: request.query, body: request.rawBody.toString("base64") }),
      payloadContext(base.id),
    );

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.integrationWebhookEvent.createMany({
        data: [{ ...base, externalEventId, eventType, signatureValid: true, payloadCiphertext: payload }],
        skipDuplicates: true,
      });
      if (count === 0) return "DUPLICATE" as const;
      await writeOutboxMessage(tx, { companyId: row.companyId, topic: ADDON_WEBHOOK_TOPIC, payload: { eventId: base.id }, correlationId });
      await tx.integrationConnection.updateMany({ where: { id: row.id, companyId: row.companyId }, data: { webhookVerifiedAt: this.clock.now() } });
      return "ACCEPTED" as const;
    });
  }

  private async alertOnRejections(row: IntegrationConnection, correlationId: string): Promise<void> {
    const since = new Date(this.clock.now().getTime() - HOUR_MS);
    const rejected = await this.prisma.integrationWebhookEvent.count({
      where: { companyId: row.companyId, connectionId: row.id, signatureValid: false, receivedAt: { gte: since } },
    });
    if (rejected < SIGNATURE_ALERT_THRESHOLD) return;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.integrationConnection.updateMany({
        where: { id: row.id, companyId: row.companyId, OR: [{ signatureAlertAt: null }, { signatureAlertAt: { lt: since } }] },
        data: { signatureAlertAt: this.clock.now() },
      });
      if (claimed.count === 1) await writeAddonAlert(tx, { companyId: row.companyId, kind: "SIGNATURE_FAILURES", addonKey: row.addonKey, correlationId });
    });
  }

  private async dispatch(input: InboundHandlerInput, commands: readonly InboundCommand[]): Promise<number> {
    const handlers = this.handlers.for(input.addon.manifest.capabilities);
    for (const command of commands) {
      for (const handler of handlers) await handler(input, command);
    }
    return handlers.length > 0 ? commands.length : 0;
  }

  // Worker side of a webhook. Throws on failure so the job is retried.
  async processEvent(companyId: string, eventId: string, correlationId: string): Promise<void> {
    const event = await this.prisma.integrationWebhookEvent.findFirst({ where: { id: eventId, companyId } });
    if (!event?.payloadCiphertext || !event.signatureValid || event.status === "PROCESSED" || event.status === "IGNORED") return;
    const row = await this.connections.require(companyId, event.connectionId);
    const addon = this.registry.find(event.addonKey);
    const finish = (status: string, code: string | null) =>
      this.prisma.integrationWebhookEvent.updateMany({
        where: { id: event.id, companyId },
        data: { status, errorCode: code, attempts: { increment: 1 }, processedAt: this.clock.now() },
      });
    const webhook = addon?.adapter.inbound?.webhook;
    // Disconnected, switched environment or unlicensed since it arrived: keep it, do nothing.
    if (!addon || !webhook || row.status === "DISCONNECTED" || row.environment !== event.environment || !(await this.entitlements.isEnabled(companyId, addon.manifest.entitlementKey))) {
      await finish("IGNORED", "CONNECTION_INACTIVE");
      return;
    }
    try {
      const stored = JSON.parse(this.vault.open(event.payloadCiphertext, payloadContext(event.id))) as { headers: Record<string, string>; query: Record<string, string>; body: string };
      const parsed = webhook.parse({ headers: stored.headers, query: stored.query, rawBody: Buffer.from(stored.body, "base64") });
      const handled = await this.dispatch({ connection: row, addon, context: this.connections.adapterContext(row, correlationId), links: this.links }, parsed.commands);
      await finish(handled > 0 ? "PROCESSED" : "IGNORED", handled > 0 ? null : "NO_HANDLER");
      await this.connections.recordSuccess(row, correlationId);
    } catch (error) {
      await finish("FAILED", errorCode(error));
      throw error;
    }
  }

  // Claims and returns the connections whose poll is due, across all companies of this deployment.
  async claimDue(limit = 50): Promise<{ companyId: string; connectionId: string }[]> {
    const now = this.clock.now();
    const due = await this.prisma.integrationConnection.findMany({
      where: { status: { in: ["ACTIVE", "DEGRADED"] }, nextPollAt: { lte: now } },
      orderBy: { nextPollAt: "asc" },
      take: limit,
    });
    const claimed: { companyId: string; connectionId: string }[] = [];
    for (const row of due) {
      const interval = this.registry.find(row.addonKey)?.manifest.inbound?.pollingIntervalSeconds;
      if (!interval) continue;
      // A degraded vendor is asked less often.
      const delay = interval * 1000 * (row.status === "DEGRADED" ? 4 : 1);
      const { count } = await this.prisma.integrationConnection.updateMany({
        where: { id: row.id, companyId: row.companyId, nextPollAt: row.nextPollAt },
        data: { nextPollAt: new Date(now.getTime() + delay) },
      });
      if (count === 1) claimed.push({ companyId: row.companyId, connectionId: row.id });
    }
    return claimed;
  }

  // One sync run. The cursor is saved only after a whole page is handled, so a failed run resumes there.
  async reconcile(companyId: string, connectionId: string, correlationId: string): Promise<"SUCCEEDED" | "FAILED" | "SKIPPED"> {
    const row = await this.connections.require(companyId, connectionId);
    const addon = this.registry.find(row.addonKey);
    const inbound = addon?.adapter.inbound;
    if (!addon || !inbound || row.status === "DISCONNECTED" || !(await this.entitlements.isEnabled(companyId, addon.manifest.entitlementKey))) return "SKIPPED";

    const runId = newId();
    await this.prisma.integrationSyncRun.create({
      data: { id: runId, companyId, connectionId, environment: row.environment, startedAt: this.clock.now(), cursor: row.pollCursor },
    });
    const counts = { itemsSeen: 0, itemsHandled: 0, itemsFailed: 0 };
    const finish = (status: "SUCCEEDED" | "FAILED", code: string | null) =>
      this.prisma.integrationSyncRun.updateMany({
        where: { id: runId, companyId },
        data: { status, errorCode: code, finishedAt: this.clock.now(), ...counts },
      });
    try {
      const context = this.connections.adapterContext(row, correlationId);
      let cursor = row.pollCursor;
      for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
        const result = await inbound.poll(context, cursor);
        counts.itemsSeen += result.commands.length;
        try {
          counts.itemsHandled += await this.dispatch({ connection: row, addon, context, links: this.links }, result.commands);
        } catch (error) {
          counts.itemsFailed += 1;
          throw error;
        }
        cursor = result.nextCursor;
        await this.prisma.integrationConnection.updateMany({ where: { id: connectionId, companyId, environment: row.environment }, data: { pollCursor: cursor } });
        await this.prisma.integrationSyncRun.updateMany({ where: { id: runId, companyId }, data: { cursor, ...counts } });
        if (!result.hasMore) break;
      }
      await finish("SUCCEEDED", null);
      await this.connections.recordSuccess(row, correlationId);
      return "SUCCEEDED";
    } catch (error) {
      await finish("FAILED", errorCode(error));
      await this.connections.recordFailure(row, errorCode(error), correlationId);
      return "FAILED";
    }
  }

  // PDPL: drop stored bodies after the retention period, keeping ids and hashes. Deployment-wide.
  async purgeOldPayloads(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - PAYLOAD_RETENTION_DAYS * 24 * HOUR_MS);
    const { count } = await this.prisma.integrationWebhookEvent.updateMany({
      where: { receivedAt: { lt: cutoff }, payloadCiphertext: { not: null } },
      data: { payloadCiphertext: null },
    });
    return count;
  }

  // Health panel: never the payload.
  async activity(companyId: string, connectionId: string) {
    await this.connections.require(companyId, connectionId);
    const [events, runs] = await Promise.all([
      this.prisma.integrationWebhookEvent.findMany({
        where: { companyId, connectionId },
        orderBy: { receivedAt: "desc" },
        take: 20,
        select: { id: true, eventType: true, status: true, errorCode: true, signatureValid: true, receivedAt: true, processedAt: true },
      }),
      this.prisma.integrationSyncRun.findMany({ where: { companyId, connectionId }, orderBy: { startedAt: "desc" }, take: 5 }),
    ]);
    return { events, runs };
  }
}
