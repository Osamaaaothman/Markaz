import type { ToolContext } from "@erp/ai";
import {
  assertNotFutureDate, averageUnitCost, deliveryBalances, findOpenFiscalPeriod,
  resolveEgsUnitId, SalesError, type SalesInvoiceIssueContext,
} from "@erp/core";
import { Prisma, type PrismaClient } from "@erp/db";
import { SalesInvoiceIssueGuard } from "../../compliance/sales-invoice-issue.guard.js";
import { ToolInputError } from "./accounting-dates.js";

const guard = new SalesInvoiceIssueGuard();
const zero = new Prisma.Decimal(0);
type CheckInput = {
  customerId: string;
  date: string;
  actualDeliveryDate?: string | undefined;
  egsUnitId?: string | null | undefined;
  documentType: SalesInvoiceIssueContext["documentType"];
};

/** Read-only preview checks. A failed lookup must not hide other problems,
 * leak an internal error or make a draft look safe to approve. */
export async function issueWarnings(db: PrismaClient, companyId: string, input: CheckInput): Promise<string[]> {
  const warnings: string[] = [];
  const capture = (error: unknown): void => {
    warnings.push(error instanceof SalesError ? `ai.error.${error.code}` : "ai.error.CHECK_UNAVAILABLE");
  };
  const date = new Date(input.date);
  try {
    await assertNotFutureDate(db, companyId, date);
  } catch (error) { capture(error); }
  try {
    if (!await findOpenFiscalPeriod(db, companyId, date)) warnings.push("ai.error.NO_OPEN_PERIOD");
  } catch (error) { capture(error); }

  // Notes inherit the original issuing unit, including an explicit null.
  let unit = input.egsUnitId;
  if (input.documentType === "INVOICE") {
    try {
      unit = await resolveEgsUnitId(db, companyId, input.egsUnitId ?? undefined);
    } catch (error) {
      unit = undefined;
      capture(error);
    }
  }
  try {
    const problems = await guard.problems(db, {
      companyId, customerId: input.customerId, documentType: input.documentType,
      egsUnitId: unit,
      actualDeliveryDate: input.actualDeliveryDate ? new Date(input.actualDeliveryDate) : undefined,
    });
    warnings.push(...problems.map((code) => `ai.error.${code}`));
  } catch (error) { capture(error); }
  return warnings;
}

type StockLine = {
  itemId?: string | null | undefined;
  quantity: string;
  unitFactor?: Prisma.Decimal | undefined;
  salesOrderLineId?: string | undefined;
  unitPrice?: string | undefined;
};

export async function stockReadiness(db: PrismaClient, ctx: ToolContext, warehouseId: string, lines: readonly StockLine[]) {
  const warnings = new Set<string>();
  const fields: { labelKey: string; value: string }[] = [];
  const totals = new Map<string, Prisma.Decimal>();
  for (const { itemId, quantity, unitFactor } of lines)
    if (itemId) totals.set(itemId, (totals.get(itemId) ?? zero).plus(new Prisma.Decimal(quantity).times(unitFactor ?? 1)));
  if (totals.size === 0) return { warnings: [], fields };
  try {
    const stock = await db.itemWarehouseStock.findMany({
      where: { companyId: ctx.actor.companyId, warehouseId, itemId: { in: [...totals.keys()] } },
      select: { itemId: true, quantity: true, value: true, lastUnitCost: true, item: { select: { code: true } } },
    });
    const canRead = await ctx.can("stock", "read");
    for (const [itemId, requested] of totals) {
      const row = stock.find((r) => r.itemId === itemId);
      const available = row?.quantity ?? zero;
      if (requested.gt(available)) {
        warnings.add("ai.error.INSUFFICIENT_STOCK");
        if (canRead) fields.push({ labelKey: "ai.col.availableStock", value: `${row ? row.item.code + " · " : ""}${requested.toString()} / ${available.toString()}` });
      }
      const cost = row && row.quantity.gt(0) ? averageUnitCost(row) : row?.lastUnitCost;
      if (cost && lines.some((l) => l.itemId === itemId && !l.salesOrderLineId && l.unitPrice && cost.times(l.unitFactor ?? 1).gt(l.unitPrice)))
        warnings.add("ai.error.BELOW_COST");
    }
  } catch {
    warnings.add("ai.error.CHECK_UNAVAILABLE");
  }
  return { warnings: [...warnings], fields };
}

export type InvoiceLine = {
  itemId?: string;
  description?: string;
  quantity: string;
  unitPrice: string;
  taxCodeId: string;
  salesOrderLineId?: string;
};

const sourceLineSelect = {
  id: true, lineNumber: true, itemId: true, description: true, unitPrice: true, taxCodeId: true, quantity: true, invoicedQuantity: true,
  deliveredQuantity: true, unitFactor: true, unitName: true, unitCode: true,
  salesOrder: { select: { companyId: true, customerId: true, status: true } },
} as const;

/** Resolve a saved handover without guessing from the latest order or invoice.
 * A line is inferred only when exactly one matching source is possible. */
export async function linkedInvoiceLines(
  db: PrismaClient,
  ctx: ToolContext,
  customerId: string,
  noteRef: string | undefined,
  requested: InvoiceLine[] | undefined,
  orderRef?: string,
) {
  const companyId = ctx.actor.companyId;
  const ids = [...new Set(requested?.flatMap((l) => l.salesOrderLineId ? [l.salesOrderLineId] : []))];
  if (!noteRef && !requested?.length) throw new SalesError("EMPTY_DOCUMENT", "Provide lines or a saved delivery note");
  if (!noteRef && !orderRef && !ids.length && requested)
    return { lines: requested, note: null, units: undefined, stockLines: requested };
  if (orderRef && !await ctx.can("sales_order", "read"))
    throw new SalesError("ORDER_LINE_NOT_FOUND", "Cannot read the source order");
  const order = orderRef ? await db.salesOrder.findFirst({
    where: { companyId, customerId, OR: [{ id: orderRef }, { number: orderRef }] },
    select: { id: true },
  }) : null;
  if (orderRef && !order) throw new SalesError("ORDER_LINE_NOT_FOUND", "Sales order not found for this customer");
  if (noteRef && !await ctx.can("sales_delivery_note", "read"))
    throw new SalesError("ORDER_LINE_NOT_FOUND", "Cannot read the source delivery note");
  const note = noteRef ? await db.goodsDeliveryNote.findFirst({
    where: { companyId, ...(order ? { salesOrderId: order.id } : {}), OR: [{ id: noteRef }, { number: noteRef }] },
    select: {
      id: true, number: true, customerId: true, warehouseId: true,
      lines: {
        orderBy: { lineNumber: "asc" },
        select: { quantity: true, salesOrderLineId: true, salesOrderLine: { select: sourceLineSelect } },
      },
    },
  }) : null;
  if (noteRef && !note) throw new SalesError("ORDER_LINE_NOT_FOUND", "Delivery note not found");
  if (note && note.customerId !== customerId) throw new SalesError("CUSTOMER_MISMATCH", "Delivery belongs to a different customer");
  const balances = note ? (await deliveryBalances(db, companyId, [note])).get(note.id) : undefined;
  const available = new Map(balances?.map((line) => [line.salesOrderLineId, line.remainingQuantity]));
  const sources = note
    ? [...new Map(note.lines.map((l) => [l.salesOrderLineId, l.salesOrderLine])).values()]
    : await db.salesOrderLine.findMany({
        where: { ...(order ? { salesOrderId: order.id } : { id: { in: ids } }), salesOrder: { companyId } },
        select: sourceLineSelect,
      });
  const remaining = new Map<string, Prisma.Decimal>();
  for (const source of sources) {
    if (source.salesOrder.companyId !== companyId || source.salesOrder.customerId !== customerId)
      throw new SalesError("CUSTOMER_MISMATCH", "Order belongs to a different customer");
    if (["CANCELLED", "INVOICED"].includes(source.salesOrder.status))
      throw new SalesError("INVALID_STATE", "Order is no longer open for invoicing");
    const open = source.quantity.minus(source.invoicedQuantity);
    // Direct order invoices also consume the delivered allowance, even without a note reference.
    remaining.set(source.id, note
      ? Prisma.Decimal.min(open, available.get(source.id) ?? 0, source.deliveredQuantity.minus(source.invoicedQuantity))
      : open);
  }
  const lines = requested ?? sources.flatMap((source): InvoiceLine[] => {
    const left = remaining.get(source.id)!;
    if (!left.gt(0)) return [];
    return [{
      salesOrderLineId: source.id, ...(source.itemId ? { itemId: source.itemId } : {}),
      description: source.description, unitPrice: source.unitPrice.toString(),
      taxCodeId: source.taxCodeId, quantity: left.toString(),
    }];
  });
  if (!lines.length) throw new SalesError("OVER_INVOICED", "No remaining quantity on this delivery");
  const resolved = lines.map((line) => {
    if (!note && !order && !line.salesOrderLineId) return line;
    const matches = sources.filter((row) =>
      (!line.salesOrderLineId || row.id === line.salesOrderLineId) &&
      row.itemId === (line.itemId ?? null) && (row.itemId || line.description === row.description) &&
      row.taxCodeId === line.taxCodeId && row.unitPrice.equals(line.unitPrice));
    const match = matches[0];
    if (order && matches.length > 1)
      throw new ToolInputError("AMBIGUOUS_ORDER_LINE", "lines", matches.map(({ id, lineNumber }) => ({ id, lineNumber })));
    if (!match || matches.length !== 1) throw new SalesError("ORDER_LINE_MISMATCH", "Choose one matching order line");
    const left = remaining.get(match.id)!.minus(line.quantity);
    if (left.lt(0)) throw new SalesError("OVER_INVOICED", "Quantity exceeds the remaining balance");
    remaining.set(match.id, left);
    return { ...line, salesOrderLineId: match.id };
  });
  // Snapshots come only from the order. Keep these internal fields out of the invoice DTO.
  const byId = new Map(sources.map((source) => [source.id, source]));
  const units = resolved.map((line) => line.salesOrderLineId ? byId.get(line.salesOrderLineId) : undefined);
  const stockLines = resolved.map((line, i) => ({ ...line, unitFactor: units[i]?.unitFactor }));
  return { lines: resolved, note, units, stockLines };
}
