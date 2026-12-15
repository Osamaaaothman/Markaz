// Fakes and test doubles implement async ports without awaiting; rejecting must stay asynchronous.
/* eslint-disable @typescript-eslint/require-await */
// One fake per port: lets ERP flows be tested without the internet, and runs the same contract
// suite as the real adapters.
import type { Money } from "@erp/shared";
import type { AdapterContext } from "../adapter.js";
import { IntegrationError } from "../errors.js";
import type { AddressDirectoryPort, NationalAddress } from "../ports/address-directory.port.js";
import type { BusinessRegistryPort, RegisteredBusiness } from "../ports/business-registry.port.js";
import type { MessagingPort, SendMessageRequest, SentMessage } from "../ports/messaging.port.js";
import type { CreatePaymentLinkRequest, GatewayPayment, GatewayRefund, PaymentGatewayPort, PaymentLink, RefundRequest } from "../ports/payment-gateway.port.js";
import { FakeVendor, fakeInbound } from "./fake-inbound.js";

export class FakePaymentGateway implements PaymentGatewayPort {
  readonly vendor = new FakeVendor();
  readonly inbound = fakeInbound(this.vendor);
  readonly features = { partialRefunds: true, settlementReport: false };
  private readonly links = new Map<string, PaymentLink & { amount: Money; reference: string }>();
  private readonly payments = new Map<string, GatewayPayment>();
  private readonly refunds = new Map<string, GatewayRefund>();

  testConnection(ctx: AdapterContext) {
    return this.vendor.testConnection(ctx.secrets);
  }

  async createPaymentLink(_ctx: AdapterContext, request: CreatePaymentLinkRequest): Promise<PaymentLink> {
    this.vendor.record("createPaymentLink");
    const externalId = `link_${request.idempotencyKey}`;
    const link = this.links.get(externalId) ?? { externalId, url: `https://pay.fake.invalid/${externalId}`, status: "OPEN" as const, amount: request.amount, reference: request.reference };
    this.links.set(externalId, link);
    return { externalId: link.externalId, url: link.url, status: link.status };
  }

  // Test helper: the customer pays the link.
  pay(linkExternalId: string): GatewayPayment {
    const link = this.links.get(linkExternalId);
    if (!link) throw new IntegrationError("NOT_FOUND", "no such link");
    const payment: GatewayPayment = { externalId: `pay_${linkExternalId}`, linkExternalId, reference: link.reference, status: "PAID", amount: link.amount, fee: null, paidAt: "2026-01-01T00:00:00Z" };
    this.payments.set(payment.externalId, payment);
    return payment;
  }

  async getPayment(_ctx: AdapterContext, externalId: string): Promise<GatewayPayment> {
    this.vendor.record("getPayment");
    const payment = this.payments.get(externalId);
    if (!payment) throw new IntegrationError("NOT_FOUND", "no such payment");
    return payment;
  }

  async findPaymentsForLink(_ctx: AdapterContext, linkExternalId: string): Promise<readonly GatewayPayment[]> {
    this.vendor.record("findPaymentsForLink");
    return [...this.payments.values()].filter((payment) => payment.linkExternalId === linkExternalId);
  }

  async refund(_ctx: AdapterContext, request: RefundRequest): Promise<GatewayRefund> {
    this.vendor.record("refund");
    const existing = this.refunds.get(request.idempotencyKey);
    if (existing) return existing;
    if (!this.payments.has(request.paymentExternalId)) throw new IntegrationError("NOT_FOUND", "no such payment");
    const refund: GatewayRefund = { externalId: `ref_${request.idempotencyKey}`, status: "REFUNDED", amount: request.amount };
    this.refunds.set(request.idempotencyKey, refund);
    return refund;
  }
}

export class FakeMessaging implements MessagingPort {
  readonly vendor = new FakeVendor();
  readonly inbound = fakeInbound(this.vendor);
  readonly features = { templates: true, documents: true, freeTextRequiresWindow: false };
  readonly sent = new Map<string, SendMessageRequest>();

  testConnection(ctx: AdapterContext) {
    return this.vendor.testConnection(ctx.secrets);
  }

  async send(_ctx: AdapterContext, request: SendMessageRequest): Promise<SentMessage> {
    this.vendor.record("send");
    if (!/^\+[1-9]\d{6,14}$/.test(request.to)) throw new IntegrationError("INVALID_REQUEST", "not an E.164 number");
    const externalId = `msg_${request.idempotencyKey}`;
    if (!this.sent.has(externalId)) this.sent.set(externalId, request);
    return { externalId, status: "ACCEPTED", cost: null };
  }

  async getDeliveryStatus(_ctx: AdapterContext, externalId: string) {
    this.vendor.record("getDeliveryStatus");
    if (!this.sent.has(externalId)) throw new IntegrationError("NOT_FOUND", "no such message");
    return "DELIVERED" as const;
  }
}

export const FAKE_BUSINESS: RegisteredBusiness = {
  nationalNumber: "7000000001",
  registrationNumber: "1010000001",
  name: "Fake Trading Co",
  status: "ACTIVE",
  entityType: "LLC",
  issuedOn: "2020-01-01",
  city: "Riyadh",
};

export class FakeBusinessRegistry implements BusinessRegistryPort {
  readonly vendor = new FakeVendor();

  testConnection(ctx: AdapterContext) {
    return this.vendor.testConnection(ctx.secrets);
  }

  async lookupBusiness(_ctx: AdapterContext, number: string): Promise<RegisteredBusiness | null> {
    this.vendor.record("lookupBusiness");
    return number === FAKE_BUSINESS.nationalNumber ? FAKE_BUSINESS : null;
  }

  async checkStatus(_ctx: AdapterContext, number: string) {
    this.vendor.record("checkStatus");
    return number === FAKE_BUSINESS.nationalNumber ? FAKE_BUSINESS.status : null;
  }
}

export const FAKE_ADDRESS: NationalAddress = {
  buildingNumber: "1234",
  street: "King Fahd Road",
  district: "Al Olaya",
  city: "Riyadh",
  postalCode: "12211",
  additionalNumber: "5678",
  region: "Riyadh",
};

export class FakeAddressDirectory implements AddressDirectoryPort {
  readonly vendor = new FakeVendor();
  readonly features = { byRegistration: true, search: true, verify: true };

  testConnection(ctx: AdapterContext) {
    return this.vendor.testConnection(ctx.secrets);
  }

  async findByRegistration(_ctx: AdapterContext, number: string) {
    this.vendor.record("findByRegistration");
    return number === FAKE_BUSINESS.nationalNumber ? [FAKE_ADDRESS] : [];
  }

  async search(_ctx: AdapterContext, text: string) {
    this.vendor.record("search");
    return FAKE_ADDRESS.street.toLowerCase().includes(text.toLowerCase()) ? [FAKE_ADDRESS] : [];
  }

  async verify(_ctx: AdapterContext, address: Pick<NationalAddress, "buildingNumber" | "postalCode" | "additionalNumber">) {
    this.vendor.record("verify");
    return address.buildingNumber === FAKE_ADDRESS.buildingNumber && address.postalCode === FAKE_ADDRESS.postalCode && address.additionalNumber === FAKE_ADDRESS.additionalNumber;
  }
}
