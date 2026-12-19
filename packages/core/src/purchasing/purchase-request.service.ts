import { resolveUnit, baseQuantity } from "../inventory/item-units.js";
import { replenishmentRows } from "../inventory/replenishment.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { lockSubmission } from "../documents/submission-lock.js";
import { Prisma, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";
import { fiscalYearKeyFor } from "../accounting/fiscal-period.util.js";
import { allocateDocumentNumber } from "../reference.js";

// PENDING (waiting for review) -> ACCEPTED (a buyer may make orders while approved quantity remains) -> PROCESSED (every
// approved quantity is on an order), or REJECTED. Rejecting an ACCEPTED request closes whatever is still unordered.
export type PurchaseRequestStatus = "PENDING" | "ACCEPTED" | "PROCESSED" | "REJECTED";

export class PurchaseRequestError extends Error {
  constructor(
    readonly code: "STALE_REPLENISHMENT" | "EMPTY_REQUEST" | "ITEM_NOT_FOUND" | "REQUEST_NOT_FOUND" | "NOT_PENDING" | "WAREHOUSE_NOT_FOUND" | "INVALID_APPROVAL" | "NOTHING_APPROVED",
    message: string,
  ) {
    super(message);
    this.name = "PurchaseRequestError";
  }
}

export interface PurchaseRequestLineInput {
  readonly itemId: string;
  readonly unitName?: string | null;
  readonly quantity: string;
  readonly notes?: string | undefined;
}

export interface CreatePurchaseRequestInput {
  // The warehouse the goods are wanted in. Required.
  readonly warehouseId: string;
  readonly notes?: string | undefined;
  readonly lines: readonly PurchaseRequestLineInput[];
}

export interface PurchaseRequestApprovalInput {
  readonly lineId: string;
  // 0 refuses the line; anything up to the requested quantity approves that much.
  readonly approvedQuantity: string;
}

export interface PurchaseRequestOrderRef {
  readonly id: string;
  readonly number: string;
}

export interface PurchaseRequestActor {
  readonly id: string;
  readonly companyId: string;
}

export interface PurchaseRequestSummary {
  readonly id: string;
  readonly number: string;
  readonly status: PurchaseRequestStatus;
  readonly notes: string | null;
  readonly rejectionReason: string | null;
  readonly lineCount: number;
  // Live orders made from this request (cancelled and rejected ones are left out).
  readonly orders: readonly PurchaseRequestOrderRef[];
  // True when at least one quantity is already on an order.
  readonly hasOrderedQuantity: boolean;
  // When the request was accepted at review, if it was.
  readonly acceptedAt: string | null;
  readonly warehouseId: string | null;
  readonly warehouseName: string | null;
  readonly warehouseNameAr: string | null;
  readonly createdAt: string;
}

export interface PurchaseRequestDetail extends PurchaseRequestSummary {
  readonly lines: readonly {
    readonly id: string;
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly itemNameAr: string | null;
    readonly unit: string;
    readonly quantity: string;
    // Null until reviewed, and on requests processed before partial approval existed.
    readonly approvedQuantity: string | null;
    readonly orderedQuantity: string;
    // Approved and not yet on an order. Zero unless the request is ACCEPTED.
    readonly remainingQuantity: string;
    readonly notes: string | null;
  }[];
}

export interface PurchaseRequestListQuery {
  readonly cursor?: string | undefined;
  readonly limit?: string | undefined;
  readonly status?: PurchaseRequestStatus | undefined;
}

export interface PurchaseRequestListPage {
  readonly data: readonly PurchaseRequestSummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

const summaryInclude = {
  warehouse: true,
  // Only set on requests processed before order lines were linked to request lines.
  purchaseOrder: { select: { id: true, number: true, status: true } },
  lines: {
    select: {
      orderedQuantity: true,
      orderLines: { select: { purchaseOrder: { select: { id: true, number: true, status: true } } } },
    },
  },
  _count: { select: { lines: true } },
} satisfies Prisma.PurchaseRequestInclude;

type RequestRow = Prisma.PurchaseRequestGetPayload<{ include: typeof summaryInclude }>;

const isLiveOrder = (order: { readonly status: string }): boolean => order.status !== "CANCELLED" && order.status !== "REJECTED";

function liveOrders(row: RequestRow): PurchaseRequestOrderRef[] {
  const linked = row.lines.flatMap((line) => line.orderLines.map((orderLine) => orderLine.purchaseOrder));
  const all = [...(row.purchaseOrder ? [row.purchaseOrder] : []), ...linked].filter(isLiveOrder);
  const byId = new Map(all.map((order) => [order.id, { id: order.id, number: order.number }]));
  return [...byId.values()].sort((a, b) => a.number.localeCompare(b.number));
}

function toSummary(row: RequestRow): PurchaseRequestSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status as PurchaseRequestStatus,
    notes: row.notes,
    rejectionReason: row.rejectionReason,
    lineCount: row._count.lines,
    orders: liveOrders(row),
    hasOrderedQuantity: row.lines.some((line) => line.orderedQuantity.gt(0)),
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    warehouseId: row.warehouseId,
    warehouseName: row.warehouse?.name ?? null,
    warehouseNameAr: row.warehouse?.nameAr ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

// An internal request to buy. It moves nothing in stock or in the ledger — it only records what
// someone needs, so a buyer can turn it into an order (PurchaseOrderService.create with
// purchaseRequestId) or turn it down here.
export class PurchaseRequestService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  async create(input: CreatePurchaseRequestInput, actor: PurchaseRequestActor, correlationId: string, submissionKey?: string, replenishment = false): Promise<PurchaseRequestSummary> {
    if (input.lines.length === 0) throw new PurchaseRequestError("EMPTY_REQUEST", "A purchase request needs at least one line");

    const id = newId();
    const created = await this.prisma.$transaction(async (tx) => {
      await lockSubmission(tx, actor.companyId, "purchase_request", submissionKey);
      if (submissionKey) {
        const existing = await tx.purchaseRequest.findFirst({ where: { companyId: actor.companyId, submissionKey }, include: summaryInclude });
        if (existing) return existing;
      }
      const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
      const items = await tx.item.findMany({ where: { id: { in: itemIds }, companyId: actor.companyId, isActive: true }, select: { id: true } });
      if (items.length !== itemIds.length) throw new PurchaseRequestError("ITEM_NOT_FOUND", "An item on the request was not found");

      const warehouse = await tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId: actor.companyId, isActive: true }, select: { id: true } });
      if (!warehouse) throw new PurchaseRequestError("WAREHOUSE_NOT_FOUND", "The warehouse was not found or is not active");

      if (replenishment) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${actor.companyId}:replenish:${input.warehouseId}`}, 0))`;
        const current = await replenishmentRows(tx, actor.companyId, input.warehouseId, itemIds);
        if (input.lines.length > 100 || itemIds.length !== input.lines.length || input.lines.some(line => {
          const row = current.data.find(r => r.itemId === line.itemId);
          return !row || !new Prisma.Decimal(line.quantity).gt(0) || new Prisma.Decimal(line.quantity).gt(row.suggested);
        })) throw new PurchaseRequestError("STALE_REPLENISHMENT", "Refresh replenishment suggestions");
      }
      const now = new Date();
      const fiscalYear = await fiscalYearKeyFor(tx, actor.companyId, now);
      const number = await allocateDocumentNumber(tx, actor.companyId, "purchase_request", "PRQ", fiscalYear);

      const units = await Promise.all(input.lines.map(async l=>{
        const unit=await resolveUnit(tx,actor.companyId,l.itemId,replenishment ? null : l.unitName);
        baseQuantity(new Prisma.Decimal(l.quantity),unit);
        return unit;
      }));
      const request = await tx.purchaseRequest.create({
        data: {
          id,
          companyId: actor.companyId,
          submissionKey: submissionKey ?? null,
          number,
          status: "PENDING",
          warehouseId: input.warehouseId,
          notes: blankToNull(input.notes),
          requestedBy: actor.id,
          correlationId,
          lines: {
            create: input.lines.map((l, index) => ({
              id: newId(),
              itemId: l.itemId,
              ...units[index]!, quantity: new Prisma.Decimal(l.quantity),
              notes: blankToNull(l.notes),
              lineNumber: index + 1,
            })),
          },
        },
        include: summaryInclude,
      });
      if (replenishment) await new PrismaAuditLogger(tx).log({ actorId: actor.id, action: "purchase_request.created", entityType: "PurchaseRequest", entityId: id, after: { ...toSummary(request), source: "replenishment" }, correlationId });
      return request;
    });

    const summary = toSummary(created);
    if (created.id === id && !replenishment) await this.audit.log({ actorId: actor.id, action: "purchase_request.created", entityType: "PurchaseRequest", entityId: id, after: { ...summary }, correlationId });
    return summary;
  }

  async list(companyId: string, query: PurchaseRequestListQuery): Promise<PurchaseRequestListPage> {
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? "50", 10) || 50, 1), 100);
    const rows = await this.prisma.purchaseRequest.findMany({
      where: { companyId, ...(query.status ? { status: query.status } : {}) },
      include: summaryInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      data: page.map(toSummary),
      pageInfo: { hasMore, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null },
    };
  }

  async get(companyId: string, id: string): Promise<PurchaseRequestDetail> {
    const row = await this.prisma.purchaseRequest.findFirst({
      where: { id, companyId },
      include: summaryInclude,
    });
    if (!row) throw new PurchaseRequestError("REQUEST_NOT_FOUND", "Purchase request not found");
    const lines = await this.prisma.purchaseRequestLine.findMany({
      where: { purchaseRequestId: row.id, purchaseRequest: { companyId } },
      orderBy: { lineNumber: "asc" },
      include: { item: true },
    });
    return {
      ...toSummary(row),
      lines: lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        itemCode: l.item.code,
        itemName: l.item.name,
        itemNameAr: l.item.nameAr,
        unit: l.unitName ?? l.item.unit,
        quantity: l.quantity.toFixed(4),
        approvedQuantity: l.approvedQuantity ? l.approvedQuantity.toFixed(4) : null,
        orderedQuantity: l.orderedQuantity.toFixed(4),
        remainingQuantity: (row.status === "ACCEPTED" ? (l.approvedQuantity ?? l.quantity).minus(l.orderedQuantity) : new Prisma.Decimal(0)).toFixed(4),
        notes: l.notes,
      })),
    };
  }

  // The review step: accepts a pending request so a buyer can make orders from it. Without `approvals` every line is
  // approved in full; with it, every line must be listed once with a quantity from 0 to what was requested. Who reviewed
  // it and when is kept. The row is locked, so two reviewers cannot decide the same request at once.
  async accept(id: string, actor: PurchaseRequestActor, correlationId: string, approvals?: readonly PurchaseRequestApprovalInput[]): Promise<PurchaseRequestSummary> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM purchase_requests WHERE id = ${id} AND company_id = ${actor.companyId} FOR UPDATE
      `;
      const current = locked[0];
      if (!current) throw new PurchaseRequestError("REQUEST_NOT_FOUND", "Purchase request not found");
      if (current.status !== "PENDING") throw new PurchaseRequestError("NOT_PENDING", "Only a request that is waiting for review can be accepted");

      const lines = await tx.purchaseRequestLine.findMany({ where: { purchaseRequestId: id }, select: { id: true, quantity: true } });
      const requested = new Map((approvals ?? []).map((a) => [a.lineId, new Prisma.Decimal(a.approvedQuantity)]));
      if (approvals && (approvals.length !== lines.length || requested.size !== lines.length || lines.some((line) => !requested.has(line.id)))) {
        throw new PurchaseRequestError("INVALID_APPROVAL", "Every line of the request must be decided exactly once");
      }
      const decided = lines.map((line) => ({ id: line.id, quantity: line.quantity, approved: requested.get(line.id) ?? line.quantity }));
      if (decided.some((line) => line.approved.lt(0) || line.approved.gt(line.quantity))) {
        throw new PurchaseRequestError("INVALID_APPROVAL", "An approved quantity must be between zero and the requested quantity");
      }
      if (!decided.some((line) => line.approved.gt(0))) {
        throw new PurchaseRequestError("NOTHING_APPROVED", "Approve at least one quantity, or reject the request with a reason");
      }
      for (const line of decided) {
        await tx.purchaseRequestLine.update({ where: { id: line.id }, data: { approvedQuantity: line.approved }, select: { id: true } });
      }
      return tx.purchaseRequest.update({
        where: { id },
        data: { status: "ACCEPTED", acceptedBy: actor.id, acceptedAt: new Date() },
        include: summaryInclude,
      });
    });
    const summary = toSummary(updated);
    const approved = await this.prisma.purchaseRequestLine.findMany({
      where: { purchaseRequestId: id, purchaseRequest: { companyId: actor.companyId } },
      orderBy: { lineNumber: "asc" },
      select: { id: true, itemId: true, quantity: true, approvedQuantity: true },
    });
    const approvedLines = approved.map((l) => ({ lineId: l.id, itemId: l.itemId, requested: l.quantity.toFixed(4), approved: l.approvedQuantity?.toFixed(4) ?? null }));
    await this.audit.log({ actorId: actor.id, action: "purchase_request.accepted", entityType: "PurchaseRequest", entityId: id, after: { ...summary, approvedLines }, correlationId });
    return summary;
  }

  async reject(id: string, reason: string, actor: PurchaseRequestActor, correlationId: string): Promise<PurchaseRequestSummary> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM purchase_requests WHERE id = ${id} AND company_id = ${actor.companyId} FOR UPDATE
      `;
      const current = locked[0];
      if (!current) throw new PurchaseRequestError("REQUEST_NOT_FOUND", "Purchase request not found");
      // Rejecting is possible at review (PENDING) and also after acceptance while quantity is still unordered; orders
      // already made stay as they are, and nothing more can be ordered.
      if (current.status !== "PENDING" && current.status !== "ACCEPTED") throw new PurchaseRequestError("NOT_PENDING", "Only a request that is waiting for review or accepted can be rejected");
      return tx.purchaseRequest.update({
        where: { id },
        data: { status: "REJECTED", rejectionReason: reason.trim(), decidedBy: actor.id, decidedAt: new Date() },
        include: summaryInclude,
      });
    });
    const summary = toSummary(updated);
    await this.audit.log({ actorId: actor.id, action: "purchase_request.rejected", entityType: "PurchaseRequest", entityId: id, after: { ...summary }, correlationId });
    return summary;
  }
}
