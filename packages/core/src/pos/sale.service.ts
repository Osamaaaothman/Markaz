import { createHash } from "node:crypto";
import { Prisma, type PosRegister, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { TransactionClient } from "../contracts.js";
import type { PaymentResult, PaymentService } from "../payments/payment.service.js";
import type { SalesInvoiceResult, SalesInvoiceService } from "../sales/sales-invoice.service.js";
import type { Approval, PosApprovalService } from "./approval.service.js";
import { PosError, type PosActor } from "./pos-errors.js";
import {
  BasePriceProvider,
  payableOf,
  priceCart,
  shopTime,
  type CartLine,
  type PosPriceProvider,
  type Promotion,
  type PromotionKind,
  type Quote,
} from "./pos-pricing.js";
import { lockOpenSession, shopDate } from "./session.service.js";

// The manager PIN is authorization, never part of the persisted transaction identity.
function requestHash(input: CheckoutInput | ReturnInput): string {
  return createHash("sha256").update(JSON.stringify(input, (key, value: unknown) => {
    if (key === "approval") return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  })).digest("hex");
}

const ZERO = new Prisma.Decimal(0);
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

export interface Tender {
  readonly method: "CASH" | "CARD";
  readonly amount: string;
  readonly reference?: string | undefined;
  readonly terminalProvider?: string | undefined;
  readonly terminalTransactionId?: string | undefined;
}

export interface CartInput {
  readonly lines: readonly CartLine[];
  readonly invoiceDiscountPercent?: string | undefined;
  readonly customerId?: string | undefined;
}

export interface CheckoutInput extends CartInput {
  readonly sessionId: string;
  // Chosen by the till once per cart: a retry returns the same sale instead of selling twice.
  readonly clientKey: string;
  // The total the cashier saw. A different server total is refused, never booked.
  readonly expectedPayable: string;
  readonly tenders: readonly Tender[];
  readonly cashReceived?: string | undefined;
  readonly approval?: Approval | undefined;
}

export interface ReturnInput {
  readonly sessionId: string;
  readonly clientKey: string;
  readonly originalInvoiceId: string;
  readonly lines: readonly { readonly originalLineId: string; readonly quantity: string }[];
  readonly refundMethod: "CASH" | "CARD";
  readonly reference?: string | undefined;
  readonly approval?: Approval | undefined;
}

export interface PosSaleResult {
  readonly id: string;
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly payable: string;
  readonly changeDue: string;
  readonly receiptToken: string;
}

// A till sale is a tax invoice plus its receipts, written by the same services the back office uses,
// in one transaction (ADR-0006 §1). Nothing here posts to revenue, VAT or stock itself.
export class PosSaleService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly invoices: SalesInvoiceService,
    private readonly payments: PaymentService,
    private readonly approvals: PosApprovalService,
    private readonly pricing: PosPriceProvider = new BasePriceProvider(),
  ) {}

  async quote(companyId: string, input: CartInput, db: TransactionClient = this.prisma): Promise<Quote> {
    const now = new Date();
    const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
    const prices = await this.pricing.prices(db, companyId, input.lines.map((l) => l.itemId), { customerId: input.customerId ?? null, at: now });
    const rows = await db.posPromotion.findMany({ where: { companyId, isActive: true } });
    const promotions: Promotion[] = rows.map((r) => ({ ...r, kind: r.kind as PromotionKind }));
    return priceCart(input.lines, prices, promotions, shopTime(now, company.timezone), input.invoiceDiscountPercent);
  }

  async checkout(input: CheckoutInput, actor: PosActor, correlationId: string): Promise<PosSaleResult> {
    const replay = await this.replay(actor, input);
    if (replay) return replay;
    const { register, quote } = await this.prepare(input, actor);
    let approverId: string | null = null;
    if (new Prisma.Decimal(quote.manualDiscountPercent).greaterThan(register.maxDiscountPercent) || quote.hasPriceOverride)
      approverId = await this.approvals.approve(quote.hasPriceOverride ? "price override" : "discount above the limit", input.approval, actor, correlationId);

    const gross = new Prisma.Decimal(quote.gross);
    const payable = payableOf(gross);
    if (!payable.equals(input.expectedPayable)) throw new PosError("PRICE_CHANGED", "Prices changed: review the cart and pay again");
    const tenders = this.checkTenders(input.tenders, payable, register);
    const cash = tenders.filter((t) => t.method === "CASH").reduce((sum, t) => sum.plus(t.amount), ZERO);
    const cashReceived = input.cashReceived === undefined ? cash : new Prisma.Decimal(input.cashReceived);
    if (cashReceived.lessThan(cash) || cashReceived.decimalPlaces() > 2 || (cash.isZero() && !cashReceived.isZero()))
      throw new PosError("PAYMENT_MISMATCH", "Invalid received cash for these tenders");

    const customerId = input.customerId ?? register.walkInCustomerId;
    const posSaleId = newId();
    const receiptToken = newId().replace(/-/g, "") + newId().replace(/-/g, "");
    let invoice: SalesInvoiceResult | undefined;
    const receipts: PaymentResult[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        receipts.length = 0;
        await lockOpenSession(tx, actor.companyId, input.sessionId, "share");
        const today = await shopDate(tx, actor.companyId);
        invoice = await this.invoices.createInvoice(
          {
            customerId,
            invoiceDate: today,
            lines: quote.lines.map((l) => ({
              itemId: l.itemId,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              taxCodeId: l.taxCodeId,
              warehouseId: register.warehouseId,
            })),
            egsUnitId: register.egsUnitId ?? undefined,
            // UNCL4461: 10 cash, 48 card — by the larger tender.
            paymentMeansCode: cash.times(2).greaterThanOrEqualTo(payable) ? "10" : "48",
          },
          actor,
          correlationId,
          `pos:${input.clientKey}`,
          tx,
        );
        if (!new Prisma.Decimal(invoice.totalGross).equals(gross)) throw new PosError("PRICE_CHANGED", "Prices changed: review the cart and pay again");

        // The books keep four decimals; the last receipt carries the sub-halala remainder, which then
        // shows up in the drawer count (ADR-0006 §5). REVIEW: accountant.
        let remaining = gross;
        const posted: { tender: Tender; amount: Prisma.Decimal; paymentId: string }[] = [];
        for (const [index, tender] of tenders.entries()) {
          const amount = index === tenders.length - 1 ? remaining : new Prisma.Decimal(tender.amount);
          remaining = remaining.minus(amount);
          const receipt = await this.payments.create(
            {
              direction: "RECEIPT",
              partyId: customerId,
              paymentDate: today,
              amount: amount.toFixed(4),
              cashAccountId: tender.method === "CASH" ? register.drawerAccountId : register.cardAccountId!,
              method: tender.method,
              reference: tender.reference,
              allocations: [{ invoiceId: invoice.id, amount: amount.toFixed(4) }],
            },
            actor,
            correlationId,
            `pos:${input.clientKey}:${index}`,
            tx,
          );
          receipts.push(receipt);
          posted.push({ tender, amount, paymentId: receipt.id });
        }

        await tx.posSale.create({
          data: {
            id: posSaleId,
            companyId: actor.companyId,
            sessionId: input.sessionId,
            clientKey: input.clientKey,
            requestHash: requestHash(input),
            kind: "SALE",
            salesInvoiceId: invoice.id,
            customerId,
            totalGross: gross,
            totalTax: new Prisma.Decimal(quote.tax),
            payable,
            tenderedCash: cashReceived,
            changeDue: cashReceived.minus(cash),
            discountTotal: new Prisma.Decimal(quote.discount),
            discounts: quote.lines.map((l, i) => ({ line: i + 1, listPrice: l.listPrice, discount: l.discount, promotionId: l.promotionId })),
            approverId,
            cashierId: actor.id,
            receiptToken,
          },
        });
        await this.createPayments(tx, actor.companyId, posSaleId, posted);
        if (customerId !== register.walkInCustomerId) await this.addPoints(tx, actor.companyId, customerId, posSaleId, gross);
      }, TX_OPTIONS);
    } catch (error) {
      // Two submissions of one cart at once: the loser returns what the winner sold.
      const winner = await this.replay(actor, input);
      if (winner) return winner;
      throw error;
    }
    await this.invoices.auditPosted("sales_invoice.posted", invoice!, actor, correlationId);
    for (const receipt of receipts) await this.payments.auditPosted("RECEIPT", receipt, actor, correlationId);
    return {
      id: posSaleId,
      invoiceId: invoice!.id,
      invoiceNumber: invoice!.number,
      payable: payable.toFixed(2),
      changeDue: cashReceived.minus(cash).toFixed(2),
      receiptToken,
    };
  }

  // What may still be returned from a till sale, found by invoice number or receipt token.
  async findSale(companyId: string, query: string) {
    const term = query.trim();
    const byToken = await this.prisma.posSale.findFirst({ where: { companyId, receiptToken: term, kind: "SALE" } });
    const invoice = await this.prisma.salesInvoice.findFirst({
      where: { companyId, documentType: "INVOICE", ...(byToken ? { id: byToken.salesInvoiceId } : { number: { equals: term, mode: "insensitive" } }) },
      select: { id: true },
    });
    const sale = invoice && (await this.prisma.posSale.findFirst({ where: { companyId, salesInvoiceId: invoice.id, kind: "SALE" } }));
    if (!sale) throw new PosError("NOT_A_POS_SALE", "No till sale has that number");
    const detail = await this.invoices.get(companyId, sale.salesInvoiceId);
    const methods = await this.prisma.posSalePayment.findMany({ where: { companyId, posSaleId: sale.id }, select: { method: true } });
    return {
      invoiceId: detail.id,
      number: detail.number,
      invoiceDate: detail.invoiceDate,
      totalGross: detail.totalGross,
      methods: [...new Set(methods.map((m) => m.method))],
      lines: detail.lines.map((l) => ({
        id: l.id,
        description: l.description,
        quantity: l.quantity,
        returnableQuantity: l.returnableQuantity,
        unitPrice: l.unitPrice,
        netAmount: l.netAmount,
        taxAmount: l.taxAmount,
      })),
    };
  }

  async refund(input: ReturnInput, actor: PosActor, correlationId: string): Promise<PosSaleResult> {
    const replay = await this.replay(actor, input);
    if (replay) return replay;
    const original = await this.prisma.posSale.findFirst({
      where: { companyId: actor.companyId, salesInvoiceId: input.originalInvoiceId, kind: "SALE" },
    });
    // Only money the till took can come back out of it.
    if (!original) throw new PosError("NOT_A_POS_SALE", "Only a till sale can be returned at the till");
    const { register } = await this.ownSession(input.sessionId, actor);
    const paidWith = await this.prisma.posSalePayment.findMany({ where: { companyId: actor.companyId, posSaleId: original.id } });
    if (input.refundMethod === "CARD" && (!register.cardAccountId || !paidWith.some((p) => p.method === "CARD")))
      throw new PosError("PAYMENT_MISMATCH", "This sale was not paid by card");
    const detail = await this.invoices.get(actor.companyId, input.originalInvoiceId);

    const posSaleId = newId();
    const receiptToken = newId().replace(/-/g, "") + newId().replace(/-/g, "");
    let note: SalesInvoiceResult | undefined;
    let voucher: PaymentResult | undefined;
    let payable = ZERO;
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockOpenSession(tx, actor.companyId, input.sessionId, "share");
        const today = await shopDate(tx, actor.companyId);
        note = await this.invoices.createCreditNote(
          {
            originalInvoiceId: input.originalInvoiceId,
            creditDate: today,
            lines: input.lines.map((l) => {
              const source = detail.lines.find((s) => s.id === l.originalLineId);
              if (!source) throw new PosError("NOT_FOUND", "A line is not on that sale");
              return {
                originalLineId: source.id,
                description: source.description,
                quantity: l.quantity,
                unitPrice: source.unitPrice,
                taxCodeId: source.taxCodeId,
                // Goods come back to the shelf of the register that takes them.
                warehouseId: source.itemId ? register.warehouseId : undefined,
              };
            }),
            egsUnitId: register.egsUnitId ?? undefined,
            paymentMeansCode: input.refundMethod === "CASH" ? "10" : "48",
          },
          actor,
          correlationId,
          `pos:${input.clientKey}`,
          tx,
        );
        const gross = new Prisma.Decimal(note.totalGross);
        payable = payableOf(gross);
        voucher = await this.payments.create(
          {
            direction: "PAYMENT",
            counterpartyKind: "CUSTOMER",
            partyId: original.customerId,
            paymentDate: today,
            amount: gross.toFixed(4),
            cashAccountId: input.refundMethod === "CASH" ? register.drawerAccountId : register.cardAccountId!,
            method: input.refundMethod,
            reference: input.reference ?? detail.number,
            allocations: [],
          },
          actor,
          correlationId,
          `pos:${input.clientKey}:0`,
          tx,
        );
        const credited = await tx.salesInvoiceLine.aggregate({ where: { salesInvoiceId: note.id }, _sum: { taxAmount: true } });
        await tx.posSale.create({
          data: {
            id: posSaleId,
            companyId: actor.companyId,
            sessionId: input.sessionId,
            clientKey: input.clientKey,
            requestHash: requestHash(input),
            kind: "RETURN",
            salesInvoiceId: note.id,
            customerId: original.customerId,
            totalGross: gross,
            totalTax: credited._sum.taxAmount ?? ZERO,
            payable,
            cashierId: actor.id,
            receiptToken,
          },
        });
        await this.createPayments(tx, actor.companyId, posSaleId, [
          { tender: { method: input.refundMethod, amount: gross.toFixed(4), reference: input.reference }, amount: gross, paymentId: voucher.id },
        ]);
        await this.reversePoints(tx, actor.companyId, original, posSaleId, gross);
      }, TX_OPTIONS);
    } catch (error) {
      const winner = await this.replay(actor, input);
      if (winner) return winner;
      throw error;
    }
    await this.invoices.auditPosted("sales_credit_note.posted", note!, actor, correlationId);
    await this.payments.auditPosted("PAYMENT", voucher!, actor, correlationId);
    return { id: posSaleId, invoiceId: note!.id, invoiceNumber: note!.number, payable: payable.toFixed(2), changeDue: "0.00", receiptToken };
  }

  private async replay(actor: PosActor, input: CheckoutInput | ReturnInput): Promise<PosSaleResult | null> {
    const { companyId } = actor;
    const { clientKey } = input;
    const sale = await this.prisma.posSale.findFirst({ where: { companyId, clientKey } });
    if (!sale) return null;
    if (sale.cashierId !== actor.id || sale.requestHash !== requestHash(input)) {
      throw new PosError("DUPLICATE", "The key belongs to a different transaction");
    }
    return this.saleResult(companyId, sale);
  }

  async recover(actor: PosActor, sessionId: string, clientKey: string): Promise<PosSaleResult | null> {
    const sale = await this.prisma.posSale.findFirst({
      where: { companyId: actor.companyId, cashierId: actor.id, sessionId, clientKey },
    });
    return sale ? this.saleResult(actor.companyId, sale) : null;
  }

  private async saleResult(companyId: string, sale: {
    id: string; salesInvoiceId: string; payable: Prisma.Decimal; changeDue: Prisma.Decimal; receiptToken: string;
  }): Promise<PosSaleResult> {
    const invoice = await this.prisma.salesInvoice.findFirstOrThrow({ where: { id: sale.salesInvoiceId, companyId }, select: { number: true } });
    return {
      id: sale.id,
      invoiceId: sale.salesInvoiceId,
      invoiceNumber: invoice.number,
      payable: sale.payable.toFixed(2),
      changeDue: sale.changeDue.toFixed(2),
      receiptToken: sale.receiptToken,
    };
  }

  private async ownSession(sessionId: string, actor: PosActor): Promise<{ register: PosRegister }> {
    const session = await this.prisma.posSession.findFirst({ where: { id: sessionId, companyId: actor.companyId } });
    if (!session) throw new PosError("NOT_FOUND", "Session not found");
    if (session.status !== "OPEN") throw new PosError("SESSION_NOT_OPEN", "This session is closed");
    if (session.cashierId !== actor.id) throw new PosError("NOT_YOUR_SESSION", "Another cashier's session is open on this register");
    return { register: await this.prisma.posRegister.findFirstOrThrow({ where: { id: session.registerId, companyId: actor.companyId } }) };
  }

  private async prepare(input: CheckoutInput, actor: PosActor): Promise<{ register: PosRegister; quote: Quote }> {
    const { register } = await this.ownSession(input.sessionId, actor);
    return { register, quote: await this.quote(actor.companyId, input) };
  }

  private checkTenders(tenders: readonly Tender[], payable: Prisma.Decimal, register: PosRegister): readonly Tender[] {
    let total = ZERO;
    for (const tender of tenders) {
      const amount = new Prisma.Decimal(tender.amount);
      if (!amount.greaterThan(0) || amount.decimalPlaces() > 2) throw new PosError("PAYMENT_MISMATCH", "Each payment is a positive amount");
      if (tender.method === "CARD" && !register.cardAccountId) throw new PosError("CARD_NOT_CONFIGURED", "This register takes no cards");
      if (tender.method === "CARD" && !tender.reference?.trim()) throw new PosError("PAYMENT_MISMATCH", "Card approval reference required");
      total = total.plus(amount);
    }
    if (tenders.length === 0 || !total.equals(payable)) throw new PosError("PAYMENT_MISMATCH", "The payments must add up to the total");
    return tenders;
  }

  private async createPayments(
    tx: TransactionClient,
    companyId: string,
    posSaleId: string,
    posted: readonly { tender: Tender; amount: Prisma.Decimal; paymentId: string }[],
  ): Promise<void> {
    await tx.posSalePayment.createMany({
      data: posted.map(({ tender, amount, paymentId }) => ({
        id: newId(),
        companyId,
        posSaleId,
        method: tender.method,
        amount,
        paymentId,
        reference: tender.reference?.trim() || null,
        terminalProvider: tender.terminalProvider ?? null,
        terminalTransactionId: tender.terminalTransactionId ?? null,
      })),
    });
  }

  // Points are a count only: they carry no money until their accounting treatment is confirmed.
  private async addPoints(tx: TransactionClient, companyId: string, customerId: string, posSaleId: string, gross: Prisma.Decimal): Promise<void> {
    const settings = await tx.posSettings.findUnique({ where: { companyId } });
    const points = gross.times(settings?.loyaltyPointsPerUnit ?? 0).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN);
    if (points.greaterThan(0)) await tx.posLoyaltyEntry.create({ data: { id: newId(), companyId, customerId, posSaleId, points } });
  }

  private async reversePoints(
    tx: TransactionClient,
    companyId: string,
    original: { id: string; customerId: string; totalGross: Prisma.Decimal },
    posSaleId: string,
    returned: Prisma.Decimal,
  ): Promise<void> {
    const earned = await tx.posLoyaltyEntry.findFirst({ where: { companyId, posSaleId: original.id } });
    if (!earned || original.totalGross.isZero()) return;
    const points = earned.points.times(returned).div(original.totalGross).toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN);
    if (points.greaterThan(0))
      await tx.posLoyaltyEntry.create({ data: { id: newId(), companyId, customerId: original.customerId, posSaleId, points: points.negated() } });
  }
}
