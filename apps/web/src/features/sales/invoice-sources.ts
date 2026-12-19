import { Money, newId } from "@erp/shared";
import type { GoodsDeliveryNoteSummary, SalesLineView, SalesOrderDetail } from "./use-sales";

export interface SourceLine {
  readonly salesOrderLineId: string;
  readonly quantity: string;
  readonly goodsDeliveryNoteId?: string;
  readonly source?: {
    readonly number: string;
    readonly ordered: string;
    readonly orderOpen: string;
    readonly quantity: string;
    readonly invoiced: string;
    readonly available: string;
    readonly sharedLimit: string;
    readonly warehouseLocked: boolean;
  };
}

const decimal = /^\d{1,15}(\.\d{1,4})?$/;
const display = (qty: Money): string => qty.toDecimalString(4).replace(/\.?0+$/, "");

export function remainingQuantity(quantity: string, used = "0"): string {
  const remaining = Money.of(quantity, "QTY").subtract(Money.of(used, "QTY"));
  return remaining.isPositive() ? display(remaining) : "0";
}

const open = (line: SalesLineView, deliveredOnly: boolean) =>
  remainingQuantity(deliveredOnly ? line.deliveredQuantity ?? "0" : line.quantity, line.invoicedQuantity);

// The source is the order itself when no delivery note is checked. Otherwise keep one
// line per note and order line so different warehouses and partial invoices stay traceable.
export function invoiceSourceLines(
  order: SalesOrderDetail,
  notes: readonly GoodsDeliveryNoteSummary[],
  previous: readonly SourceLine[] = [],
) {
  if (order.status === "INVOICED" || order.status === "CANCELLED") return [];
  const documents = notes.length ? notes : [null];
  const used = new Map<string, Money>();
  return documents.flatMap((note) => order.lines.flatMap((line) => {
    const balance = note?.billingLines?.find((row) => row.salesOrderLineId === line.id);
    if (note && !balance) return [];
    const sharedLimit = open(line, !!note);
    const limit = Money.of(sharedLimit, order.currency);
    const available = Money.of(balance?.remainingQuantity ?? sharedLimit, order.currency);
    const allocated = used.get(line.id) ?? Money.zero(order.currency);
    const remaining = limit.subtract(allocated);
    const prefill = available.compareTo(remaining) < 0 ? available : remaining;
    if (!available.isPositive() || !limit.isPositive()) return [];
    const old = previous.find((row) => row.salesOrderLineId === line.id && row.goodsDeliveryNoteId === note?.id);
    const quantity = old?.quantity ?? (prefill.isPositive() ? display(prefill) : "");
    if (decimal.test(quantity)) used.set(line.id, allocated.add(Money.of(quantity, order.currency)));
    return [{
      key: newId(),
      itemId: line.itemId ?? "",
      description: line.itemId ? "" : line.description,
      quantity,
      unitName: line.unitName ?? "",
      unitFactor: line.unitFactor ?? "1",
      unitPrice: line.unitPrice.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1"),
      taxCodeId: line.taxCodeId,
      warehouseId: line.itemId ? note?.warehouseId ?? "" : "",
      salesOrderLineId: line.id,
      ...(note ? { goodsDeliveryNoteId: note.id } : {}),
      source: {
        number: note?.number ?? order.number,
        ordered: line.quantity,
        orderOpen: open(line, false),
        quantity: balance?.deliveredQuantity ?? line.quantity,
        invoiced: balance?.invoicedQuantity ?? line.invoicedQuantity ?? "0",
        available: display(available.compareTo(limit) < 0 ? available : limit),
        sharedLimit,
        warehouseLocked: !!note?.warehouseId,
      },
    }];
  }));
}

export function sourceTotals(lines: readonly SourceLine[]) {
  const totals = new Map<string, Money>();
  for (const line of lines) {
    if (!line.salesOrderLineId || !decimal.test(line.quantity)) continue;
    const sum = totals.get(line.salesOrderLineId) ?? Money.zero("QTY");
    totals.set(line.salesOrderLineId, sum.add(Money.of(line.quantity, "QTY")));
  }
  return totals;
}

export function noteBalanceAfterInvoice(
  source: NonNullable<SourceLine["source"]>,
  quantity: string,
  total: Money | undefined,
): string {
  const note = remainingQuantity(source.available, quantity);
  const shared = remainingQuantity(source.sharedLimit, total?.toDecimalString(4));
  return Money.of(note, "QTY").compareTo(Money.of(shared, "QTY")) < 0 ? note : shared;
}

export function exceedsSource(line: SourceLine, totals: ReadonlyMap<string, Money>): boolean {
  if (!line.source || !decimal.test(line.quantity)) return false;
  const { available, sharedLimit } = line.source;
  if (Money.of(line.quantity, "QTY").compareTo(Money.of(available, "QTY")) > 0) return true;
  const total = totals.get(line.salesOrderLineId) ?? Money.zero("QTY");
  return total.compareTo(Money.of(sharedLimit, "QTY")) > 0;
}
