// Customer messaging (WhatsApp, SMS). Invariants a caller can rely on:
// - send is idempotent on idempotencyKey where the vendor allows it; callers also record what was sent;
// - phone numbers are E.164 ("+9665..."); the adapter converts to the vendor's format;
// - "accepted" is not "delivered": delivery arrives later through getDeliveryStatus or inbound commands.
import type { Money } from "@erp/shared";
import type { AddonAdapter, AdapterContext } from "../adapter.js";

export type MessageContent =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "template";
      readonly template: string;
      readonly language: "ar" | "en";
      readonly variables: readonly string[];
      // The ERP's own signed, expiring URL. Never user input (SSRF).
      readonly documentUrl?: string;
      readonly documentName?: string;
    };

export interface SendMessageRequest {
  readonly idempotencyKey: string;
  readonly to: string;
  readonly content: MessageContent;
}

export type DeliveryStatus = "ACCEPTED" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "OPTED_OUT";

export interface SentMessage {
  readonly externalId: string;
  readonly status: DeliveryStatus;
  readonly cost: Money | null;
}

export interface MessagingPort extends AddonAdapter {
  readonly features: {
    readonly templates: boolean;
    readonly documents: boolean;
    // Free text only inside a reply window (WhatsApp).
    readonly freeTextRequiresWindow: boolean;
  };
  send(ctx: AdapterContext, request: SendMessageRequest): Promise<SentMessage>;
  // Absent when the vendor reports delivery only by webhook.
  getDeliveryStatus?(ctx: AdapterContext, externalId: string): Promise<DeliveryStatus>;
}
