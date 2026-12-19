import { Prisma } from "@erp/db";
import type { TransactionClient } from "../contracts.js";
import { SalesError } from "./sales-lines.js";
import type { CreateSalesInvoiceInput } from "./sales-invoice.service.js";

interface BillingSource {
  readonly id: string;
  readonly lines: readonly {
    readonly salesOrderLineId: string;
    readonly quantity: Prisma.Decimal;
  }[];
}

export interface DeliveryBalance {
  readonly salesOrderLineId: string;
  readonly deliveredQuantity: string;
  readonly invoicedQuantity: string;
  readonly remainingQuantity: string;
}

// One order line can appear multiple times on a note. The billable bucket is the pair,
// not the item (two lines can agree different prices for the very same item).
export async function deliveryBalances(
  tx: TransactionClient,
  companyId: string,
  notes: readonly BillingSource[],
): Promise<Map<string, DeliveryBalance[]>> {
  const ids = notes.map((note) => note.id);
  const balances = new Map<string, DeliveryBalance[]>();
  if (!ids.length) return balances;

  // Old invoices only have the header FK. New single-note invoices have both FKs.
  // Prefer the line FK, never count both. A void releases its allocations automatically.
  const posted = await tx.salesInvoiceLine.findMany({
    where: {
      salesInvoice: { companyId, documentType: "INVOICE", voidRecord: null },
      salesOrderLineId: { not: null },
      OR: [
        { goodsDeliveryNoteId: { in: ids } },
        { goodsDeliveryNoteId: null, salesInvoice: { goodsDeliveryNoteId: { in: ids } } },
      ],
    },
    select: {
      quantity: true,
      salesOrderLineId: true,
      goodsDeliveryNoteId: true,
      salesInvoice: { select: { goodsDeliveryNoteId: true } },
    },
  });
  const billed = new Map<string, Map<string, Prisma.Decimal>>();
  for (const line of posted) {
    const id = (line.goodsDeliveryNoteId ?? line.salesInvoice.goodsDeliveryNoteId)!;
    const orderLineId = line.salesOrderLineId!;
    const bucket = billed.get(id) ?? new Map<string, Prisma.Decimal>();
    bucket.set(orderLineId, (bucket.get(orderLineId) ?? new Prisma.Decimal(0)).plus(line.quantity));
    billed.set(id, bucket);
  }

  for (const note of notes) {
    const delivered = new Map<string, Prisma.Decimal>();
    for (const { salesOrderLineId, quantity } of note.lines) {
      delivered.set(salesOrderLineId, (delivered.get(salesOrderLineId) ?? new Prisma.Decimal(0)).plus(quantity));
    }
    balances.set(note.id, [...delivered].map(([salesOrderLineId, quantity]) => {
      const used = billed.get(note.id)?.get(salesOrderLineId) ?? new Prisma.Decimal(0);
      return {
        salesOrderLineId,
        deliveredQuantity: quantity.toFixed(4),
        invoicedQuantity: used.toFixed(4),
        remainingQuantity: Prisma.Decimal.max(0, quantity.minus(used)).toFixed(4),
      };
    }));
  }
  return balances;
}

// Called after locking and validating the order lines, before stock or journal writes.
// Direct order billing keeps the existing policy. It reduces what can subsequently be
// billed as delivered without pretending we know which specific note it paid for.
export async function validateDeliveryBilling(
  tx: TransactionClient,
  companyId: string,
  input: CreateSalesInvoiceInput,
  orderLines: readonly {
    readonly id: string;
    readonly salesOrderId: string;
    readonly deliveredQuantity: Prisma.Decimal;
    readonly invoicedQuantity: Prisma.Decimal;
  }[],
  claimed: ReadonlyMap<string, Prisma.Decimal>,
): Promise<string | null> {
  const sources = input.lines.map((line) => line.goodsDeliveryNoteId ?? input.goodsDeliveryNoteId ?? undefined);
  const ids = [...new Set(sources.filter((id): id is string => id !== undefined))];
  if (!ids.length) return null;
  // Clients that link only the header expect the original order error code.
  const overInvoiced = input.goodsDeliveryNoteId && input.lines.every((line) => !line.goodsDeliveryNoteId)
    ? "OVER_INVOICED" : "DELIVERY_OVER_INVOICED";
  const orderId = orderLines[0]?.salesOrderId;
  if (!orderId || orderLines.some((line) => line.salesOrderId !== orderId) ||
      (input.goodsDeliveryNoteId && ids.some((id) => id !== input.goodsDeliveryNoteId))) {
    throw new SalesError("ORDER_LINE_MISMATCH", "Select delivery notes from one sales order");
  }

  const notes = await tx.goodsDeliveryNote.findMany({
    where: { companyId, salesOrderId: orderId, customerId: input.customerId, id: { in: ids } },
    select: { id: true, warehouseId: true, lines: { select: { salesOrderLineId: true, quantity: true } } },
  });
  const balances = await deliveryBalances(tx, companyId, notes);
  const available = new Map(notes.map((note) => [note.id, {
    warehouseId: note.warehouseId,
    lines: new Map(balances.get(note.id)!.map((line) => [line.salesOrderLineId, new Prisma.Decimal(line.remainingQuantity)])),
  }]));

  input.lines.forEach((line, index) => {
    const source = available.get(sources[index] ?? "");
    const orderLineId = line.salesOrderLineId;
    const left = orderLineId ? source?.lines.get(orderLineId) : undefined;
    if (!source || !orderLineId || !left) {
      throw new SalesError("ORDER_LINE_MISMATCH", "Each line must be on the selected delivery note", index + 1);
    }
    if (line.itemId && source.warehouseId && source.warehouseId !== line.warehouseId) {
      throw new SalesError("DELIVERY_WAREHOUSE_MISMATCH", "Use the delivery note's warehouse", index + 1);
    }
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > 4 || quantity.gt(left)) {
      throw new SalesError(overInvoiced, "Quantity exceeds unbilled delivery", index + 1);
    }
    source.lines.set(orderLineId, left.minus(quantity));
  });

  for (const line of orderLines) {
    if (claimed.get(line.id)!.gt(line.deliveredQuantity.minus(line.invoicedQuantity))) {
      throw new SalesError(overInvoiced, "Quantity exceeds unbilled deliveries on this order line");
    }
  }
  return ids.length === 1 ? ids[0]! : null;
}
