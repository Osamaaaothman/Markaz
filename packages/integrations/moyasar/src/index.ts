import { createHash, timingSafeEqual } from "node:crypto";
import {
  IntegrationError,
  type AdapterContext,
  type CreatePaymentLinkRequest,
  type PaymentGatewayPort,
  type GatewayPayment,
  type RawWebhookRequest,
  type InboundCapability,
  type ConnectionTestResult,
} from "@erp/integrations-contract";
import { HttpClient } from "@erp/integrations-runtime";
import { Money } from "@erp/shared";
import { z } from "zod";
export { MOYASAR_MANIFEST } from "./manifest.js";

function unexpected(): never {
  throw new IntegrationError("UNEXPECTED_RESPONSE", "Invalid gateway response");
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : unexpected();
}
function json(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return unexpected();
  }
}
const uuid = z.string().uuid();
const units = z.number().int().nonnegative();
const statuses = {
  initiated: "PENDING",
  verified: "PENDING",
  authorized: "AUTHORIZED",
  paid: "PAID",
  captured: "PAID",
  failed: "FAILED",
  refunded: "REFUNDED",
  voided: "VOIDED",
  expired: "EXPIRED",
} as const;
const payment = z.object({
  id: uuid,
  invoice_id: uuid.nullish(),
  amount: units,
  fee: units.nullish(),
  currency: z.literal("SAR"),
  status: z.enum(statusesKeys()),
  refunded: units,
  captured: units.optional(),
  metadata: z.object({ linkId: z.string().optional() }).nullish(),
  updated_at: z.string().optional(),
});
function statusesKeys() {
  return Object.keys(statuses) as [keyof typeof statuses, ...(keyof typeof statuses)[]];
}
const invoice = z.object({
  id: uuid,
  amount: units,
  currency: z.literal("SAR"),
  status: z.string(),
  url: z.string(),
  description: z.string(),
  metadata: z.object({ linkId: uuid.optional() }).nullish(),
  payments: z.array(payment).optional(),
});
const event = z.object({
  id: uuid,
  live: z.literal(false),
  type: z.enum([
    "payment_paid",
    "payment_captured",
    "payment_refunded",
    "payment_failed",
    "payment_voided",
  ]),
  secret_token: z.string(),
  data: z.object({ id: uuid }),
});
const digest = (s: string) => createHash("sha256").update(s).digest();
const fromUnits = (n: number) => Money.of(String(n), "SAR").multiply("0.01");
function mapPayment(p: z.infer<typeof payment>): GatewayPayment {
  if (p.refunded > p.amount || (p.status === "captured" && p.captured !== p.amount)) unexpected();
  const status =
    p.refunded > 0
      ? p.refunded === p.amount
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED"
      : statuses[p.status];
  return {
    externalId: p.id,
    linkExternalId: p.invoice_id ?? null,
    reference: p.metadata?.linkId ?? null,
    status,
    amount: fromUnits(p.amount),
    fee: p.fee == null ? null : fromUnits(p.fee),
    paidAt: status === "PAID" ? (p.updated_at ?? null) : null,
  };
}

export class MoyasarPaymentGateway implements PaymentGatewayPort {
  readonly features = { partialRefunds: false, settlementReport: false };
  constructor(private readonly transport: typeof fetch = fetch) {}
  private async request(
    ctx: AdapterContext,
    path: string,
    method: "GET" | "PUT" | "POST" = "GET",
    body?: object,
  ) {
    const key = ctx.secrets.apiKey;
    if (ctx.environment !== "SANDBOX" || !key || !/^sk_test_[^\s:]+$/.test(key))
      throw new IntegrationError("KEY_ENVIRONMENT_MISMATCH", "Test key required");
    const client = new HttpClient({ logger: ctx.logger, fetch: this.transport });
    const result = await client.send({
      method,
      url: "https://api.moyasar.com/v1/" + path,
      signal: ctx.signal,
      headers: {
        Authorization: "Basic " + Buffer.from(key + ":").toString("base64"),
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return json(result.body);
  }
  async testConnection(ctx: AdapterContext): Promise<ConnectionTestResult> {
    try {
      parse(
        z.object({ payments: z.array(z.unknown()) }),
        await this.request(ctx, "payments?page=1"),
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, code: e instanceof IntegrationError ? e.code : "UNEXPECTED_RESPONSE" };
    }
  }
  async createPaymentLink(ctx: AdapterContext, r: CreatePaymentLinkRequest) {
    const amount = Number(r.amount.multiply("100").toDecimalString(0));
    if (
      r.amount.currency !== "SAR" ||
      !Number.isSafeInteger(amount) ||
      amount < 100 ||
      !fromUnits(amount).equals(r.amount) ||
      !uuid.safeParse(r.reference).success ||
      r.reference !== r.idempotencyKey
    )
      throw new IntegrationError("INVALID_REQUEST", "Invalid payment link");
    // Invoice creation has no documented payment given_id guarantee. Never retry this POST.
    const description = r.description + " [" + r.reference + "]";
    const data = parse(
      invoice,
      await this.request(ctx, "invoices", "POST", {
        amount,
        currency: "SAR",
        description,
        ...(r.expiresAt ? { expired_at: r.expiresAt } : {}),
      }),
    );
    if (
      data.status !== "initiated" ||
      data.amount !== amount ||
      data.description !== description ||
      (data.metadata?.linkId !== undefined && data.metadata.linkId !== r.reference) ||
      !data.url.startsWith("https://checkout.moyasar.com/invoices/" + data.id) ||
      data.url.split("?")[0] !== "https://checkout.moyasar.com/invoices/" + data.id
    )
      unexpected();
    return { externalId: data.id, url: data.url, status: "OPEN" as const };
  }
  async getPayment(ctx: AdapterContext, id: string) {
    const p = parse(payment, await this.request(ctx, "payments/" + parse(uuid, id)));
    if (p.id !== id) unexpected();
    const mapped = mapPayment(p);
    if (!p.invoice_id || mapped.reference || mapped.status !== "PAID") return mapped;
    // Hosted invoices may not copy metadata to their payment attempts. Bind via the retrieved invoice.
    const source = parse(invoice, await this.request(ctx, "invoices/" + p.invoice_id));
    if (source.id !== p.invoice_id || !source.payments?.some((x) => x.id === p.id)) unexpected();
    const ref = /\[([a-f0-9-]{36})\]$/i.exec(source.description)?.[1];
    return {
      ...mapped,
      reference:
        source.amount === p.amount &&
        ref &&
        (!source.metadata?.linkId || source.metadata.linkId === ref)
          ? ref
          : null,
    };
  }
  async findPaymentsForLink(ctx: AdapterContext, id: string) {
    const data = parse(invoice, await this.request(ctx, "invoices/" + parse(uuid, id)));
    if (data.id !== id) unexpected();
    return (data.payments ?? []).map(mapPayment);
  }
  async cancelPaymentLink(ctx: AdapterContext, id: string) {
    const data = parse(
      z.object({ id: uuid, status: z.literal("canceled") }),
      await this.request(ctx, "invoices/" + parse(uuid, id) + "/cancel", "PUT"),
    );
    if (data.id !== id) unexpected();
  }
  refund(): Promise<never> {
    return Promise.reject(new IntegrationError("UNSUPPORTED", "Refunds disabled"));
  }
  readonly inbound: InboundCapability = {
    webhook: {
      verify(ctx, req) {
        try {
          const e = parse(event, json(req.rawBody.toString()));
          const token = ctx.secrets.webhookSecret;
          return ctx.environment === "SANDBOX" &&
            token &&
            token.length >= 16 &&
            timingSafeEqual(digest(token), digest(e.secret_token))
            ? { ok: true }
            : { ok: false, reason: "BAD_SECRET" };
        } catch {
          return { ok: false, reason: "MALFORMED" };
        }
      },
      parse(req: RawWebhookRequest) {
        const e = parse(event, json(req.rawBody.toString()));
        return {
          externalEventId: e.id,
          eventType: e.type,
          commands: [
            {
              type: "payment.updated",
              externalType: "payment",
              externalId: e.data.id,
              occurredAt: null,
            },
          ],
        };
      },
    },
    // Scope reconciliation to ERP-issued invoices instead of scanning unrelated merchant payments.
    poll(ctx) {
      return Promise.resolve({
        commands: [
          {
            type: "payment.reconcile",
            externalType: "connection",
            externalId: ctx.connectionId,
            occurredAt: null,
          },
        ],
        nextCursor: null,
        hasMore: false,
      });
    },
  };
}
