import { Prisma } from "@erp/db";
import type { TransactionClient } from "../contracts.js";
import { PurchaseOrderError } from "./purchase-order.error.js";

// How order lines draw down an accepted purchase request, and give the quantity back when the order is
// cancelled or rejected. Both directions lock the request row, so two buyers cannot take the same
// remaining quantity, and both run inside the caller's order transaction.

interface RequestedOrderLine {
  readonly itemId: string;
  readonly quantity: string;
  readonly purchaseRequestLineId?: string | undefined;
}

export interface RequestUsage {
  // Writes the new ordered quantities and closes the request when nothing approved remains. Call after
  // the order exists.
  readonly apply: () => Promise<void>;
}

// Validates the order lines against the request. Returns null for an order not made from a request.
export async function consumeRequestQuantities(
  tx: TransactionClient,
  actor: { readonly id: string; readonly companyId: string },
  purchaseRequestId: string | undefined,
  orderLines: readonly RequestedOrderLine[],
): Promise<RequestUsage | null> {
  const linked = orderLines.filter((line) => line.purchaseRequestLineId !== undefined);
  if (!purchaseRequestId) {
    if (linked.length > 0) throw new PurchaseOrderError("REQUEST_LINE_MISMATCH", "An order line names a request line but the order names no purchase request");
    return null;
  }

  const locked = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM purchase_requests WHERE id = ${purchaseRequestId} AND company_id = ${actor.companyId} FOR UPDATE
  `;
  const request = locked[0];
  if (!request) throw new PurchaseOrderError("REQUEST_NOT_FOUND", "Purchase request not found");
  // An order is made only from a request that has been accepted at review.
  if (request.status !== "ACCEPTED") throw new PurchaseOrderError("REQUEST_NOT_ACCEPTED", "This purchase request has not been accepted for buying");
  if (linked.length === 0) throw new PurchaseOrderError("REQUEST_LINE_MISMATCH", "An order from a purchase request needs at least one of its lines");

  const requestLines = await tx.purchaseRequestLine.findMany({
    where: { purchaseRequestId },
    select: { id: true, itemId: true, quantity: true, approvedQuantity: true, orderedQuantity: true },
  });
  const byId = new Map(requestLines.map((line) => [line.id, line]));
  const taken = new Map<string, Prisma.Decimal>();
  for (const line of linked) {
    const source = byId.get(line.purchaseRequestLineId ?? "");
    if (!source || source.itemId !== line.itemId) {
      throw new PurchaseOrderError("REQUEST_LINE_MISMATCH", "An order line does not match the purchase request line it names");
    }
    taken.set(source.id, (taken.get(source.id) ?? new Prisma.Decimal(0)).plus(line.quantity));
  }

  const after = requestLines.map((line) => {
    const approved = line.approvedQuantity ?? line.quantity;
    const ordered = line.orderedQuantity.plus(taken.get(line.id) ?? 0);
    if (taken.has(line.id) && ordered.gt(approved)) {
      throw new PurchaseOrderError("OVER_APPROVED_QUANTITY", "Cannot order more than the quantity still remaining on the purchase request");
    }
    return { id: line.id, approved, ordered };
  });

  return {
    apply: async () => {
      for (const line of after.filter((l) => taken.has(l.id))) {
        await tx.purchaseRequestLine.update({ where: { id: line.id }, data: { approvedQuantity: line.approved, orderedQuantity: line.ordered }, select: { id: true } });
      }
      if (after.every((line) => line.ordered.gte(line.approved))) {
        await tx.purchaseRequest.update({ where: { id: purchaseRequestId }, data: { status: "PROCESSED", decidedBy: actor.id, decidedAt: new Date() } });
      }
    },
  };
}

// Gives back what a cancelled or rejected order had taken. A fully processed request opens again for the
// freed quantity; a rejected one stays closed.
export async function releaseRequestQuantities(tx: TransactionClient, companyId: string, purchaseOrderId: string): Promise<void> {
  const orderLines = await tx.purchaseOrderLine.findMany({
    where: { purchaseOrderId, purchaseOrder: { companyId }, purchaseRequestLineId: { not: null } },
    select: { quantity: true, purchaseRequestLine: { select: { id: true, purchaseRequestId: true } } },
  });
  const freed = new Map<string, { requestId: string; quantity: Prisma.Decimal }>();
  for (const line of orderLines) {
    const source = line.purchaseRequestLine;
    if (!source) continue;
    const previous = freed.get(source.id)?.quantity ?? new Prisma.Decimal(0);
    freed.set(source.id, { requestId: source.purchaseRequestId, quantity: previous.plus(line.quantity) });
  }

  for (const requestId of [...new Set([...freed.values()].map((f) => f.requestId))].sort()) {
    const locked = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM purchase_requests WHERE id = ${requestId} AND company_id = ${companyId} FOR UPDATE
    `;
    const request = locked[0];
    if (!request) throw new PurchaseOrderError("REQUEST_NOT_FOUND", "Purchase request not found");
    for (const [lineId, entry] of freed) {
      if (entry.requestId !== requestId) continue;
      await tx.purchaseRequestLine.update({ where: { id: lineId }, data: { orderedQuantity: { decrement: entry.quantity } }, select: { id: true } });
    }
    if (request.status === "PROCESSED") {
      await tx.purchaseRequest.update({ where: { id: requestId }, data: { status: "ACCEPTED", decidedBy: null, decidedAt: null } });
    }
  }
}
