// Worker side of the add-on platform: webhook processing, alerts and polling.
import type { Job, Processor } from "bullmq";
import type { PrismaClient } from "@erp/db";
import { getDocumentTranslator } from "../i18n/server-i18n.js";
import type { OutboxJobData } from "../jobs/outbox-relay.js";
import type { EmailTransport } from "../notifications/email-transport.js";
import { renderGenericNotice } from "../notifications/notification-templates.js";
import type { AddonPlatform } from "./addon-platform.js";

export const ADDON_RECONCILE_QUEUE = "addon-reconcile";
export const ADDON_RETENTION_QUEUE = "addon-retention";
export const ADDON_RECONCILE_TICK_MS = 30_000;

export function createWebhookProcessor(platform: AddonPlatform): Processor<OutboxJobData> {
  return async (job: Job<OutboxJobData>) => {
    const { eventId } = job.data.payload as { eventId?: unknown };
    if (typeof eventId !== "string" || !job.data.companyId) throw new Error("invalid add-on webhook job");
    await platform.inbound.processEvent(job.data.companyId, eventId, job.data.correlationId);
  };
}

const ALERT_KINDS = ["DEGRADED", "RECOVERED", "SIGNATURE_FAILURES", "LICENSE_INVALID"];

// Emails everyone in the company who may manage add-ons. Users have no language preference yet, so the
// message is sent in Arabic, the product's default.
export function createAlertProcessor(prisma: PrismaClient, platform: AddonPlatform, transport: EmailTransport): Processor<OutboxJobData> {
  return async (job: Job<OutboxJobData>) => {
    const { kind, addonKey } = job.data.payload as { kind?: unknown; addonKey?: unknown };
    const companyId = job.data.companyId;
    if (typeof kind !== "string" || !ALERT_KINDS.includes(kind) || !companyId) throw new Error("invalid add-on alert job");
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true, nameAr: true } });
    if (!company) return;
    const recipients = await prisma.user.findMany({
      where: { companyId, isActive: true, roles: { some: { role: { permissions: { some: { permission: { code: "addon:manage" } } } } } } },
      select: { email: true },
    });
    const t = await getDocumentTranslator("ar");
    const addon = typeof addonKey === "string" ? (platform.registry.find(addonKey)?.manifest.vendor.name ?? addonKey) : "";
    for (const user of recipients) {
      await transport.send(
        await renderGenericNotice({
          language: "ar",
          to: user.email,
          recipientName: user.email,
          companyName: company.nameAr ?? company.name,
          message: t(`addonAlerts.${kind}`, { addon }),
        }),
      );
    }
  };
}

export async function runReconcileTick(platform: AddonPlatform, correlationId: string): Promise<number> {
  const due = await platform.inbound.claimDue();
  for (const { companyId, connectionId } of due) {
    await platform.inbound.reconcile(companyId, connectionId, correlationId).catch(() => "FAILED" as const);
  }
  return due.length;
}
