// Alerts are outbox messages carrying codes only; the worker turns them into translated emails.
import { writeOutboxMessage } from "../outbox/outbox-writer.js";
import type { TransactionClient } from "../contracts.js";

export const ADDON_ALERT_TOPIC = "addon.alert";
export const ADDON_WEBHOOK_TOPIC = "addon.webhook.received";

export type AddonAlertKind = "DEGRADED" | "RECOVERED" | "SIGNATURE_FAILURES" | "LICENSE_INVALID";

export async function writeAddonAlert(
  tx: TransactionClient,
  alert: { companyId: string; kind: AddonAlertKind; addonKey: string | null; correlationId: string },
): Promise<void> {
  await writeOutboxMessage(tx, {
    companyId: alert.companyId,
    topic: ADDON_ALERT_TOPIC,
    payload: { kind: alert.kind, addonKey: alert.addonKey },
    correlationId: alert.correlationId,
  });
}
