import type { PrismaClient } from "@erp/db";
import { writeOutboxMessage, type DepreciationAutomationService, type DepreciationJobEvent } from "@erp/core";
import { getDocumentTranslator } from "../i18n/server-i18n.js";
import { NOTIFICATIONS_QUEUE, type NotificationPayload } from "../notifications/notification.job.js";

export const DEPRECIATION_AUTO_QUEUE = "depreciation-auto";
export const DEPRECIATION_AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000;

const MESSAGE_KEYS: Record<DepreciationJobEvent["outcome"], string> = {
  POSTED: "depreciationJob.posted",
  SKIPPED_LOCKED: "depreciationJob.skippedLocked",
  STOPPED_REVERSED: "depreciationJob.stoppedReversed",
  FAILED: "depreciationJob.failed",
};

// One tick: every company with automation on gets its due months. A company that fails must not stop the others, so the
// failures are collected and thrown at the end for the job's own retry and alerting.
export async function runDepreciationAutomation(prisma: PrismaClient, automation: DepreciationAutomationService, correlationId: string): Promise<void> {
  const failures: unknown[] = [];
  for (const companyId of await automation.enabledCompanies()) {
    try {
      const events = await automation.runDue(companyId, correlationId);
      if (events.length > 0) await notify(prisma, automation, companyId, events, correlationId);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, "Automatic depreciation failed for some companies");
}

async function notify(prisma: PrismaClient, automation: DepreciationAutomationService, companyId: string, events: readonly DepreciationJobEvent[], correlationId: string): Promise<void> {
  const settings = await automation.settings(companyId);
  if (!settings.notifyEmail) return;
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, nameAr: true } });
  const t = await getDocumentTranslator(settings.notifyLanguage);
  const message = events
    .map((e) => t(MESSAGE_KEYS[e.outcome], { period: `${e.periodYear}-${String(e.periodMonth).padStart(2, "0")}`, code: e.errorCode ?? "" }))
    .join("\n");
  const payload: NotificationPayload = {
    to: settings.notifyEmail,
    language: settings.notifyLanguage,
    recipientName: settings.notifyEmail,
    companyName: (settings.notifyLanguage === "ar" && company.nameAr) || company.name,
    message,
  };
  await prisma.$transaction((tx) => writeOutboxMessage(tx, { companyId, topic: NOTIFICATIONS_QUEUE, payload: { ...payload }, correlationId }));
}
