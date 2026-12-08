// Shared port suites. Every adapter package calls these, so two adapters of one port really are
// interchangeable. Uses Jest globals.
import { Money } from "@erp/shared";
import type { AdapterContext } from "../adapter.js";
import { IntegrationError } from "../errors.js";
import type { AddressDirectoryPort, NationalAddress } from "../ports/address-directory.port.js";
import type { BusinessRegistryPort } from "../ports/business-registry.port.js";
import type { MessagingPort } from "../ports/messaging.port.js";
import type { PaymentGatewayPort } from "../ports/payment-gateway.port.js";

// Obviously fake values for the fake vendor.
const FAKE_SECRETS: Readonly<Record<string, string>> = { ["apiKey"]: "fk_test_1", webhookSecret: "whsec" };

export function testContext(secrets = FAKE_SECRETS): AdapterContext {
  return {
    connectionId: "00000000-0000-0000-0000-000000000001",
    environment: "SANDBOX",
    secrets,
    config: {},
    webhookUrl: null,
    correlationId: "test",
    clock: { now: () => new Date("2026-01-01T00:00:00Z") },
    logger: { info: () => undefined, warn: () => undefined },
    signal: new AbortController().signal,
  };
}

export interface PaymentGatewayHarness {
  readonly adapter: PaymentGatewayPort;
  readonly context: AdapterContext;
  // Makes the link paid in the vendor sandbox or the recorded fixtures.
  readonly payLink: (linkExternalId: string) => Promise<void>;
}

export function runPaymentGatewayContract(factory: () => PaymentGatewayHarness): void {
  describe("PaymentGatewayPort contract", () => {
    const request = () => ({ idempotencyKey: "contract-1", amount: Money.of("115.00", "SAR"), description: "Invoice", reference: "INV-1", expiresAt: null });

    it("creates one link per idempotency key", async () => {
      const { adapter, context } = factory();
      const first = await adapter.createPaymentLink(context, request());
      const second = await adapter.createPaymentLink(context, request());
      expect(second.externalId).toBe(first.externalId);
      expect(first.status).toBe("OPEN");
      expect(first.url).toMatch(/^https:\/\//);
    });

    it("reports a paid link with the same amount and reference", async () => {
      const { adapter, context, payLink } = factory();
      const link = await adapter.createPaymentLink(context, request());
      expect(await adapter.findPaymentsForLink(context, link.externalId)).toEqual([]);
      await payLink(link.externalId);
      const [found] = await adapter.findPaymentsForLink(context, link.externalId);
      expect(found?.status).toBe("PAID");
      expect(found?.amount.equals(request().amount)).toBe(true);
      expect(found?.reference).toBe("INV-1");
      expect((await adapter.getPayment(context, found!.externalId)).externalId).toBe(found!.externalId);
    });

    it("refunds once per idempotency key", async () => {
      const { adapter, context, payLink } = factory();
      const link = await adapter.createPaymentLink(context, request());
      await payLink(link.externalId);
      const [payment] = await adapter.findPaymentsForLink(context, link.externalId);
      const refund = { idempotencyKey: "refund-1", paymentExternalId: payment!.externalId, amount: request().amount };
      const first = await adapter.refund(context, refund);
      expect((await adapter.refund(context, refund)).externalId).toBe(first.externalId);
    });

    it("raises IntegrationError NOT_FOUND for an unknown payment", async () => {
      const { adapter, context } = factory();
      await expect(adapter.getPayment(context, "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
  });
}

export function runMessagingContract(factory: () => { readonly adapter: MessagingPort; readonly context: AdapterContext }): void {
  describe("MessagingPort contract", () => {
    const request = { idempotencyKey: "m-1", to: "+966500000000", content: { kind: "template" as const, template: "erp_invoice_issued", language: "ar" as const, variables: ["A"] } };

    it("accepts a message once per idempotency key", async () => {
      const { adapter, context } = factory();
      const first = await adapter.send(context, request);
      expect((await adapter.send(context, request)).externalId).toBe(first.externalId);
      expect(["ACCEPTED", "SENT"]).toContain(first.status);
    });

    it("rejects a number that is not E.164", async () => {
      const { adapter, context } = factory();
      await expect(adapter.send(context, { ...request, to: "0500000000" })).rejects.toBeInstanceOf(IntegrationError);
    });
  });
}

export function runBusinessRegistryContract(factory: () => { readonly adapter: BusinessRegistryPort; readonly context: AdapterContext; readonly knownNumber: string; readonly unknownNumber: string }): void {
  describe("BusinessRegistryPort contract", () => {
    it("finds a known business and returns null for an unknown one", async () => {
      const { adapter, context, knownNumber, unknownNumber } = factory();
      expect((await adapter.lookupBusiness(context, knownNumber, { language: "ar", detail: "BASIC" }))?.nationalNumber).toBe(knownNumber);
      expect(await adapter.lookupBusiness(context, unknownNumber, { language: "ar", detail: "BASIC" })).toBeNull();
      expect(await adapter.checkStatus(context, unknownNumber)).toBeNull();
    });
  });
}

export function runAddressDirectoryContract(factory: () => { readonly adapter: AddressDirectoryPort; readonly context: AdapterContext; readonly known: NationalAddress; readonly knownNumber: string }): void {
  describe("AddressDirectoryPort contract", () => {
    it("serves every operation it declares", async () => {
      const { adapter, context, known, knownNumber } = factory();
      if (adapter.features.verify) {
        expect(await adapter.verify(context, known)).toBe(true);
        expect(await adapter.verify(context, { ...known, buildingNumber: "0000" })).toBe(false);
      }
      if (adapter.features.search) expect((await adapter.search(context, known.street, "en")).length).toBeGreaterThan(0);
      if (adapter.features.byRegistration) expect((await adapter.findByRegistration(context, knownNumber, "en")).length).toBeGreaterThan(0);
    });
  });
}
