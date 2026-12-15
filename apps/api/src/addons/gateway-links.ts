import {
  AddonError,
  loadOutstanding,
  type InboundHandler,
  type ConnectionService,
  type AddonRegistry,
} from "@erp/core";
import type { PrismaClient, IntegrationConnection } from "@erp/db";
import { Money, newId, type Clock } from "@erp/shared";
import { IntegrationError, type PaymentGatewayPort } from "@erp/integrations-contract";

const scope = (row: IntegrationConnection) => ({
  companyId: row.companyId,
  connectionId: row.id,
  environment: "SANDBOX",
});
const active = ["CREATING", "OPEN", "PAID", "NEEDS_REVIEW"];
function ready(row: IntegrationConnection) {
  if (
    row.environment !== "SANDBOX" ||
    !row.sandboxTestedAt ||
    !["ACTIVE", "DEGRADED"].includes(row.status)
  )
    throw new AddonError("CONNECTION_DISCONNECTED", "Test the connection first");
}

export class GatewayLinks {
  constructor(
    private readonly db: PrismaClient,
    private readonly clock: Clock,
    private readonly registry: AddonRegistry,
    private readonly connections: ConnectionService,
  ) {}
  private gateway(row: IntegrationConnection) {
    ready(row);
    const addon = this.registry.get(row.addonKey);
    if (!addon.manifest.capabilities.includes("payment-gateway"))
      throw new AddonError("ADDON_UNKNOWN", "Gateway required");
    return addon.adapter as PaymentGatewayPort;
  }
  async current(row: IntegrationConnection, salesInvoiceId: string) {
    const link = await this.db.paymentLink.findFirst({
      where: { ...scope(row), salesInvoiceId },
      orderBy: { createdAt: "desc" },
    });
    if (!link) return null;
    const expired = link.status === "OPEN" && link.expiresAt <= this.clock.now();
    return {
      id: link.id,
      status: expired ? "EXPIRED" : link.status,
      amount: link.amount.toFixed(2),
      expiresAt: link.expiresAt,
      url: !expired && link.status === "OPEN" ? link.url : null,
    };
  }
  async create(
    row: IntegrationConnection,
    salesInvoiceId: string,
    createdBy: string,
    correlationId: string,
  ) {
    const gateway = this.gateway(row);
    const ctx = this.connections.adapterContext(row, correlationId);
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + Number(ctx.config.linkExpiryDays ?? 1) * 86400000);
    const id = newId();
    const reserved = await this.db.$transaction(async (tx) => {
      const [invoice] = await loadOutstanding(tx, row.companyId, "SALES", {
        ids: [salesInvoiceId],
      });
      if (
        !invoice ||
        invoice.currency !== "SAR" ||
        invoice.outstanding.lt(1) ||
        invoice.outstanding.decimalPlaces() > 2
      )
        throw new AddonError(
          "INVALID_FIELDS",
          "A posted SAR invoice with at least one riyal due is required",
        );
      const where = { ...scope(row), salesInvoiceId };
      await tx.paymentLink.updateMany({
        where: { ...where, status: "OPEN", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      const { count } = await tx.paymentLink.createMany({
        data: [
          {
            ...where,
            id,
            createdBy,
            expiresAt,
            partyId: invoice.partyId,
            status: "CREATING",
            amount: invoice.outstanding,
            currency: "SAR",
          },
        ],
        skipDuplicates: true,
      });
      if (
        !count &&
        !(await tx.paymentLink.findFirst({ where: { ...where, status: { in: active } } }))
      )
        throw new AddonError("LINK_CONFLICT", "Previous link needs review");
      return count ? invoice : null;
    });
    if (reserved) {
      const where = { ...scope(row), id, status: "CREATING" };
      try {
        const result = await gateway.createPaymentLink(ctx, {
          idempotencyKey: id,
          reference: id,
          amount: Money.of(reserved.outstanding.toString(), "SAR"),
          description: reserved.number,
          expiresAt: expiresAt.toISOString(),
        });
        await this.db.paymentLink.updateMany({
          where,
          data: { status: "OPEN", externalId: result.externalId, url: result.url },
        });
      } catch (e) {
        const declined =
          e instanceof IntegrationError &&
          ["INVALID_REQUEST", "AUTH_FAILED", "KEY_ENVIRONMENT_MISMATCH"].includes(e.code);
        await this.db.paymentLink.updateMany({
          where,
          data: { status: declined ? "FAILED" : "NEEDS_REVIEW" },
        });
      }
    }
    return this.current(row, salesInvoiceId);
  }
  async cancel(
    row: IntegrationConnection,
    salesInvoiceId: string,
    id: string,
    correlationId: string,
  ) {
    const gateway = this.gateway(row);
    const where = { ...scope(row), salesInvoiceId, id, status: "OPEN" };
    const link = await this.db.paymentLink.findFirst({ where });
    if (!link?.externalId || !gateway.cancelPaymentLink)
      throw new AddonError("LINK_CONFLICT", "No open link");
    try {
      await gateway.cancelPaymentLink(
        this.connections.adapterContext(row, correlationId),
        link.externalId,
      );
    } catch {
      throw new AddonError("LINK_CONFLICT", "Cancellation unconfirmed");
    }
    await this.db.paymentLink.updateMany({ where, data: { status: "CANCELLED" } });
    return this.current(row, salesInvoiceId);
  }
  readonly handle: InboundHandler = async ({ connection: row, context }, command) => {
    if (!["payment.updated", "payment.reconcile"].includes(command.type)) return;
    const gateway = this.gateway(row);
    const where = scope(row);
    const verify = async (id: string) => {
      const payment = await gateway.getPayment(context, id);
      if (
        !payment.linkExternalId ||
        !["PAID", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)
      )
        return;
      const link = await this.db.paymentLink.findFirst({
        where: { ...where, externalId: payment.linkExternalId },
      });
      if (!link) return;
      const match =
        payment.externalId === id &&
        payment.reference === link.id &&
        payment.amount.equals(Money.of(link.amount.toString(), link.currency)) &&
        payment.status === "PAID";
      // A sandbox result never changes the invoice balance or creates a receipt.
      const updated = await this.db.paymentLink.updateMany({
        where: { ...where, id: link.id, status: "OPEN", expiresAt: { gt: this.clock.now() } },
        data: match ? { status: "PAID", paidPaymentId: id } : { status: "NEEDS_REVIEW" },
      });
      if (!updated.count)
        await this.db.paymentLink.updateMany({
          where: {
            ...where,
            id: link.id,
            OR: [
              { status: "OPEN" },
              { status: "PAID", ...(match ? { paidPaymentId: { not: id } } : {}) },
            ],
          },
          data: { status: "NEEDS_REVIEW" },
        });
      if (!updated.count)
        await this.db.paymentLink.updateMany({
          where: { ...where, id: link.id, status: { in: ["CANCELLED", "EXPIRED"] } },
          data: { status: "LATE_PAYMENT" },
        });
    };
    if (command.type === "payment.updated") return verify(command.externalId);
    if (command.type !== "payment.reconcile") return;
    const now = this.clock.now();
    await this.db.paymentLink.updateMany({
      where: { ...where, status: "CREATING", createdAt: { lt: new Date(now.getTime() - 600000) } },
      data: { status: "NEEDS_REVIEW" },
    });
    const links = await this.db.paymentLink.findMany({
      where: { ...where, status: "OPEN" },
      orderBy: [{ checkedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: 20,
    });
    for (const link of links) {
      if (!link.externalId) continue;
      await this.db.paymentLink.updateMany({
        where: { ...where, id: link.id },
        data: { checkedAt: now },
      });
      for (const attempt of await gateway.findPaymentsForLink(context, link.externalId))
        await verify(attempt.externalId);
      await this.db.paymentLink.updateMany({
        where: { ...where, id: link.id, status: "OPEN", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
    }
  };
}
