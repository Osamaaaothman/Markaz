import { resolveUnit, snapshot, baseQuantity, type UnitSnapshot } from "./item-units.js";
import { Prisma, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAccountingEngine, IAuditLogger, TransactionClient } from "../contracts.js";
import { companyCurrency } from "../accounting/company-currency.util.js";
import { findOpenFiscalPeriod } from "../accounting/fiscal-period.util.js";
import { AccountMappingService } from "./account-mapping.service.js";
import { receiveStock, recordSettlements, settlementJournalLines, type CostSettlement } from "./provisional-cost.repo.js";
import { lockSubmission } from "../documents/submission-lock.js";
import { allocateDocumentNumber } from "../reference.js";
import { fiscalYearKeyFor } from "../accounting/fiscal-period.util.js";

export class GoodsReceiptError extends Error {
  constructor(
    readonly code: "WAREHOUSE_NOT_FOUND" | "ITEM_NOT_FOUND" | "NO_OPEN_PERIOD" | "EMPTY_RECEIPT",
    message: string,
  ) {
    super(message);
    this.name = "GoodsReceiptError";
  }
}

export interface GoodsReceiptLineInput {
  readonly itemId: string;
  readonly unitName?: string | null;
  readonly sourceUnit?: UnitSnapshot;
  readonly quantity: string;
  readonly unitCost: string;
  // Set by purchasing when this quantity is received against an order line (M5). The receipt
  // only records the link; the order's own bookkeeping belongs to the purchasing service.
  readonly purchaseOrderLineId?: string | undefined;
}

export interface CreateGoodsReceiptInput {
  readonly warehouseId: string;
  readonly partyId?: string | undefined;
  readonly purchaseOrderId?: string | undefined;
  readonly documentDate: Date;
  readonly reference?: string | undefined;
  readonly lines: readonly GoodsReceiptLineInput[];
}

export interface GoodsReceiptActor {
  readonly id: string;
  readonly companyId: string;
}

export interface GoodsReceiptSummary {
  readonly id: string;
  readonly number: string;
  readonly documentDate: string;
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly warehouseNameAr: string | null;
  // The supplier, when one was recorded.
  readonly partyId: string | null;
  readonly partyName: string | null;
  readonly partyNameAr: string | null;
  // The order it was received against, if any (null = a direct receipt).
  readonly purchaseOrderId: string | null;
  readonly purchaseOrderNumber: string | null;
  readonly reference: string | null;
  readonly lines: readonly GoodsReceiptLineDetail[];
  readonly lineCount: number;
  readonly totalValue: string;
}

export interface GoodsReceiptLineDetail {
  readonly lineNumber: number;
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly itemNameAr: string | null;
  readonly unit: string;
  readonly quantity: string;
  readonly unitCost: string;
  readonly value: string;
}

export interface GoodsReceiptDetail extends GoodsReceiptSummary {
  readonly currency: string;
  readonly journalEntryId: string | null;
}

export interface GoodsReceiptListQuery {
  readonly search?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: string | undefined;
  readonly warehouseId?: string | undefined;
}

export interface GoodsReceiptListPage {
  readonly data: readonly GoodsReceiptSummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export interface GoodsReceiptResult {
  readonly id: string;
  readonly number: string;
  readonly journalEntryId: string | null;
}

const RECEIPT_INCLUDE = {
  warehouse: { select: { name: true, nameAr: true } },
  party: { select: { name: true, nameAr: true } },
  purchaseOrder: { select: { number: true } },
  lines: { orderBy: { lineNumber: "asc" as const }, include: { item: { select: { code: true, name: true, nameAr: true, unit: true } } } },
} as const;

type ReceiptRow = Prisma.GoodsReceiptGetPayload<{ include: typeof RECEIPT_INCLUDE }>;

function toReceiptSummary(r: ReceiptRow): GoodsReceiptSummary {
  return {
    id: r.id,
    number: r.number,
    documentDate: r.documentDate.toISOString().slice(0, 10),
    warehouseId: r.warehouseId,
    warehouseName: r.warehouse.name,
    warehouseNameAr: r.warehouse.nameAr,
    partyId: r.partyId,
    partyName: r.party?.name ?? null,
    partyNameAr: r.party?.nameAr ?? null,
    purchaseOrderId: r.purchaseOrderId,
    purchaseOrderNumber: r.purchaseOrder?.number ?? null,
    reference: r.reference,
    lines: r.lines.map((l) => ({
      lineNumber: l.lineNumber,
      itemId: l.itemId,
      itemCode: l.item.code,
      itemName: l.item.name,
      itemNameAr: l.item.nameAr,
      unit: l.unitName ?? l.item.unit,
      quantity: l.quantity.toFixed(4),
      unitCost: l.unitCost.toFixed(4),
      value: l.value.toFixed(4),
    })),
    lineCount: r.lines.length,
    totalValue: r.lines.reduce((sum, l) => sum.plus(l.value), new Prisma.Decimal(0)).toFixed(4),
  };
}

// A receipt not yet matched to a supplier invoice: Inventory increases, GRN-Payables (goods
// received, not yet invoiced) increases by the same amount — docs/14-MILESTONES.md M4 decision.
// The submission key protects physical quantities and cost settlements as well as the ledger.
export class GoodsReceiptService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly engine: IAccountingEngine,
    private readonly accountMappings: AccountMappingService,
    private readonly audit: IAuditLogger,
  ) {}

  async list(companyId: string, query: GoodsReceiptListQuery): Promise<GoodsReceiptListPage> {
    const search = query.search?.trim();
    const contains = { contains: search ?? "", mode: "insensitive" as const };
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? "50", 10) || 50, 1), 100);
    const rows = await this.prisma.goodsReceipt.findMany({
      where: {
        companyId,
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        documentDate: {
          ...(query.from ? { gte: new Date(query.from) } : {}),
          ...(query.to ? { lte: new Date(query.to) } : {}),
        },
        ...(search ? { OR: [
          { number: contains },
          { reference: contains }, { purchaseOrder: { companyId, number: contains } },
          { party: { companyId, OR: [{ name: contains }, { nameAr: contains }] } },
          { warehouse: { companyId, OR: [{ name: contains }, { nameAr: contains }] } },
          { lines: { some: { item: { companyId, OR: [{ code: contains }, { name: contains }, { nameAr: contains }] } } } },
        ] } : {}),
      },
      include: RECEIPT_INCLUDE,
      orderBy: [{ documentDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { data: page.map(toReceiptSummary), pageInfo: { hasMore, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null } };
  }

  async get(id: string, companyId: string): Promise<GoodsReceiptDetail | null> {
    const row = await this.prisma.goodsReceipt.findFirst({ where: { id, companyId }, include: RECEIPT_INCLUDE });
    if (!row) return null;
    const { defaultCurrency } = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { defaultCurrency: true } });
    return {
      ...toReceiptSummary(row),
      currency: defaultCurrency,
      journalEntryId: row.journalEntryId,
    };
  }

  async create(
    input: CreateGoodsReceiptInput,
    actor: GoodsReceiptActor,
    correlationId: string,
    idempotencyKey: string,
  ): Promise<GoodsReceiptResult> {
    const result = await this.prisma.$transaction((tx) => this.createIn(tx, input, actor, correlationId, idempotencyKey));
    await this.auditPosted(result, actor, correlationId);
    return result;
  }

  // The same posting, inside a transaction the caller already holds — purchasing receives against
  // an order in one transaction with the order's own counters (docs/02 §5: document, movement,
  // entry and counters commit together or not at all). The caller audits after it commits.
  async createIn(
    tx: TransactionClient,
    input: CreateGoodsReceiptInput,
    actor: GoodsReceiptActor,
    correlationId: string,
    idempotencyKey: string,
  ): Promise<GoodsReceiptResult> {
    await lockSubmission(tx, actor.companyId, "goods_receipt", idempotencyKey);
    const previous = await tx.goodsReceipt.findFirst({ where: { companyId: actor.companyId, submissionKey: idempotencyKey } });
    if (previous) return { id: previous.id, number: previous.number, journalEntryId: previous.journalEntryId };
    if (input.lines.length === 0) {
      throw new GoodsReceiptError("EMPTY_RECEIPT", "A goods receipt needs at least one line");
    }

    const warehouse = await tx.warehouse.findFirst({
      where: { id: input.warehouseId, companyId: actor.companyId, isActive: true },
      select: { id: true },
    });
    if (!warehouse) throw new GoodsReceiptError("WAREHOUSE_NOT_FOUND", "Warehouse not found");

    const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
    const items = await tx.item.findMany({ where: { id: { in: itemIds }, companyId: actor.companyId, isActive: true } });
    const itemsById = new Map(items.map((i) => [i.id, i]));
    for (const itemId of itemIds) {
      if (!itemsById.has(itemId)) throw new GoodsReceiptError("ITEM_NOT_FOUND", `Item ${itemId} not found`);
    }

    const period = await findOpenFiscalPeriod(tx, actor.companyId, input.documentDate);
    if (!period) throw new GoodsReceiptError("NO_OPEN_PERIOD", "No open fiscal period covers this document date");
    const currency = await companyCurrency(tx, actor.companyId);

    const inventoryAccountId = await this.accountMappings.resolve(tx, actor.companyId, "INVENTORY");
    const grniAccountId = await this.accountMappings.resolve(tx, actor.companyId, "GRNI");

    // Apply every line's receipt to its stock row before posting anything, so a problem in
    // line 3 rolls back lines 1-2 as well — one document, one unit of work.
    let totalValue = new Prisma.Decimal(0);
    const costSettlements: CostSettlement[] = [];
    const lineRecords: (UnitSnapshot & {
      itemId: string;
      quantity: Prisma.Decimal;
      unitCost: Prisma.Decimal;
      value: Prisma.Decimal;
      purchaseOrderLineId: string | null;
    })[] = [];
    for (const line of input.lines) {
      const quantity = new Prisma.Decimal(line.quantity);
      const unit=await resolveUnit(tx,actor.companyId,line.itemId,line.unitName,line.sourceUnit);
      const unitCost = new Prisma.Decimal(line.unitCost);
      const value = quantity.times(unitCost).toDecimalPlaces(4);
      costSettlements.push(...await receiveStock(tx, { companyId: actor.companyId, itemId: line.itemId, warehouseId: input.warehouseId }, baseQuantity(quantity,unit), value));
      totalValue = totalValue.plus(value);
      lineRecords.push({ ...unit, itemId: line.itemId, quantity, unitCost, value, purchaseOrderLineId: line.purchaseOrderLineId ?? null });
    }

    const receiptId = newId();
    const journalLines = [
      ...(totalValue.isZero() ? [] : [
        { accountId: inventoryAccountId, debit: totalValue.toFixed(4), description: "Goods receipt" },
        { accountId: grniAccountId, credit: totalValue.toFixed(4), description: "Goods receipt" },
      ]),
      ...settlementJournalLines(costSettlements, inventoryAccountId),
    ];
    const posting = journalLines.length === 0 ? {
      journalEntryId: null,
      number: await allocateDocumentNumber(tx, actor.companyId, "goods_receipt", "GRN", await fiscalYearKeyFor(tx, actor.companyId, input.documentDate)),
    } : await this.engine.postEntry(
      {
        companyId: actor.companyId,
        fiscalPeriodId: period.id,
        entryDate: input.documentDate,
        postingDate: input.documentDate,
        currency,
        lines: journalLines,
        sourceModule: "inventory",
        sourceDocumentType: "goods_receipt",
        sourceDocumentId: receiptId,
        actorId: actor.id,
        correlationId,
        idempotencyKey,
      },
      tx,
    );

    const number = posting.number;
    await recordSettlements(tx, costSettlements, { type: "goods_receipt", id: receiptId }, posting.journalEntryId, actor.id, correlationId);
    await tx.goodsReceipt.create({
      data: {
        id: receiptId,
        submissionKey: idempotencyKey,
        companyId: actor.companyId,
        number,
        warehouseId: input.warehouseId,
        partyId: input.partyId ?? null,
        purchaseOrderId: input.purchaseOrderId ?? null,
        documentDate: input.documentDate,
        reference: input.reference ?? null,
        journalEntryId: posting.journalEntryId,
        actorId: actor.id,
        correlationId,
        lines: {
          create: lineRecords.map((l, index) => ({
            id: newId(),
            itemId: l.itemId,
            ...snapshot(l), quantity: l.quantity,
            unitCost: l.unitCost,
            value: l.value,
            lineNumber: index + 1,
            purchaseOrderLineId: l.purchaseOrderLineId,
          })),
        },
      },
    });

    await tx.stockMovement.createMany({
      data: lineRecords.map((l) => ({
        id: newId(),
        companyId: actor.companyId,
        itemId: l.itemId,
        warehouseId: input.warehouseId,
        movementType: "RECEIPT",
        quantity: baseQuantity(l.quantity,l),
        unitCost: l.unitCost.div(l.unitFactor).toDecimalPlaces(4),
        value: l.value,
        sourceDocumentType: "goods_receipt",
        sourceDocumentId: receiptId,
        journalEntryId: posting.journalEntryId,
        actorId: actor.id,
        correlationId,
      })),
    });

    await tx.costLayer.createMany({
      data: lineRecords.map((l) => ({
        id: newId(),
        companyId: actor.companyId,
        itemId: l.itemId,
        warehouseId: input.warehouseId,
        receivedAt: input.documentDate,
        quantityReceived: baseQuantity(l.quantity,l),
        quantityRemaining: baseQuantity(l.quantity,l),
        unitCost: l.unitCost.div(l.unitFactor).toDecimalPlaces(4),
        sourceDocumentId: receiptId,
      })),
    });

    return { id: receiptId, number, journalEntryId: posting.journalEntryId };
  }

  async auditPosted(result: GoodsReceiptResult, actor: GoodsReceiptActor, correlationId: string): Promise<void> {
    await this.audit.log({
      actorId: actor.id,
      action: "goods_receipt.posted",
      entityType: "GoodsReceipt",
      entityId: result.id,
      after: { ...result },
      correlationId,
    });
  }
}
