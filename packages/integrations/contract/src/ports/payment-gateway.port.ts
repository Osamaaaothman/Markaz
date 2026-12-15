// Online payments. Invariants a caller can rely on:
// - createPaymentLink and refund are idempotent on idempotencyKey: a retry never charges or refunds twice;
// - amounts are Money in the stated currency; unit conversion (halalas, decimals) stays in the adapter;
// - nothing here posts to the ledger. A paid status is acted on only after getPayment confirms it.
import type { Money } from "@erp/shared";
import type { AddonAdapter, AdapterContext } from "../adapter.js";

export type PaymentLinkStatus = "OPEN" | "PAID" | "EXPIRED" | "CANCELLED";
export type GatewayPaymentStatus = "PENDING" | "AUTHORIZED" | "PAID" | "FAILED" | "REFUNDED" | "VOIDED" | "PARTIALLY_REFUNDED" | "EXPIRED";

export interface CreatePaymentLinkRequest {
  readonly idempotencyKey: string;
  readonly amount: Money;
  readonly description: string;
  // Echoed back by the vendor on payments, to match them to the ERP record.
  readonly reference: string;
  readonly expiresAt: string | null;
}

export interface PaymentLink {
  readonly externalId: string;
  readonly url: string;
  readonly status: PaymentLinkStatus;
}

export interface GatewayPayment {
  readonly externalId: string;
  readonly linkExternalId: string | null;
  readonly reference: string | null;
  readonly status: GatewayPaymentStatus;
  readonly amount: Money;
  readonly fee: Money | null;
  readonly paidAt: string | null;
}

export interface RefundRequest {
  readonly idempotencyKey: string;
  readonly paymentExternalId: string;
  readonly amount: Money;
}

export interface GatewayRefund {
  readonly externalId: string;
  readonly status: "PENDING" | "REFUNDED" | "FAILED";
  readonly amount: Money;
}

export interface GatewaySettlement {
  readonly externalId: string;
  readonly settledAt: string;
  readonly gross: Money;
  readonly fee: Money;
  readonly feeVat: Money;
  readonly net: Money;
  readonly paymentExternalIds: readonly string[];
}

export interface PaymentGatewayPort extends AddonAdapter {
  readonly features: {
    readonly partialRefunds: boolean;
    readonly settlementReport: boolean;
  };
  createPaymentLink(ctx: AdapterContext, request: CreatePaymentLinkRequest): Promise<PaymentLink>;
  cancelPaymentLink?(ctx: AdapterContext, id: string): Promise<void>;
  getPayment(ctx: AdapterContext, externalId: string): Promise<GatewayPayment>;
  findPaymentsForLink(ctx: AdapterContext, linkExternalId: string): Promise<readonly GatewayPayment[]>;
  refund(ctx: AdapterContext, request: RefundRequest): Promise<GatewayRefund>;
  listSettlements?(ctx: AdapterContext, range: { readonly from: string; readonly to: string }): Promise<readonly GatewaySettlement[]>;
}
