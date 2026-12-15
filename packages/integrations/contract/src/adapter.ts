// What every adapter shares. Invariants a caller can rely on:
// - an adapter never posts to the ledger, numbers a document or writes audit rows;
// - verifyWebhook and parseWebhook do no I/O;
// - poll and webhooks describe the same facts as the same InboundCommand values.
import type { Clock } from "@erp/shared";
import type { Environment } from "./manifest.js";

export interface IntegrationLogger {
  info(data: Record<string, unknown>, message: string): void;
  warn(data: Record<string, unknown>, message: string): void;
}

// Everything an adapter call may use. Secrets live only in memory for one call.
export interface AdapterContext {
  readonly connectionId: string;
  readonly environment: Environment;
  readonly secrets: Readonly<Record<string, string>>;
  readonly config: Readonly<Record<string, unknown>>;
  // Public URL of this connection's webhook, or null when the deployment has none.
  readonly webhookUrl: string | null;
  readonly correlationId: string;
  readonly clock: Clock;
  readonly logger: IntegrationLogger;
  readonly signal: AbortSignal;
}

export type ConnectionTestResult =
  | { readonly ok: true; readonly accountLabel?: string }
  | { readonly ok: false; readonly code: import("./errors.js").IntegrationErrorCode };

export interface RawWebhookRequest {
  // Lower-cased header names.
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  // Exact bytes received: signatures are computed over them.
  readonly rawBody: Buffer;
}

export type WebhookVerification = { readonly ok: true } | { readonly ok: false; readonly reason: "BAD_SIGNATURE" | "BAD_SECRET" | "MALFORMED" };

// A fact the vendor reported. The body is never trusted for money: handlers re-read by id.
export interface InboundCommand {
  readonly type: string; // ERP vocabulary, e.g. "payment.updated"
  readonly externalType: string; // e.g. "payment", "order"
  readonly externalId: string;
  readonly occurredAt: string | null;
}

export interface ParsedWebhookEvent {
  // The vendor's event id; null makes the platform use a hash of the body.
  readonly externalEventId: string | null;
  readonly eventType: string;
  readonly commands: readonly InboundCommand[];
}

export interface PollPage {
  readonly commands: readonly InboundCommand[];
  // Saved after this page is handled; the next call resumes from it.
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

export interface InboundCapability {
  // Absent when the vendor sends no webhooks.
  readonly webhook?: {
    verify(ctx: AdapterContext, request: RawWebhookRequest): WebhookVerification;
    parse(request: RawWebhookRequest): ParsedWebhookEvent;
    // GET verification handshake (Meta). Returns the body to echo, or null to refuse.
    challenge?(ctx: AdapterContext, query: Readonly<Record<string, string | undefined>>): string | null;
  };
  poll(ctx: AdapterContext, cursor: string | null): Promise<PollPage>;
}

export interface AddonAdapter {
  testConnection(ctx: AdapterContext): Promise<ConnectionTestResult>;
  readonly inbound?: InboundCapability;
}
