import { Prisma, type PrismaClient } from "@erp/db";
import type { TransactionClient } from "../contracts.js";

export async function replenishmentRows(
  db: TransactionClient,
  companyId: string,
  warehouseId: string,
  itemIds?: readonly string[],
  cursor?: string,
) {
  const items = await db.item.findMany({
    where: {
      companyId,
      isActive: true,
      reorderPoint: { gt: 0 },
      ...(itemIds ? { id: { in: [...itemIds] } } : {}),
    },
    select: { id: true, code: true, name: true, nameAr: true, unit: true, reorderPoint: true },
    orderBy: { id: "asc" },
    take: 101,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = items.slice(0, 100);
  const ids = page.map((i) => i.id);
  const [stocks, waiting, approved, orders] = await Promise.all([
    db.itemWarehouseStock.findMany({
      where: { companyId, warehouseId, itemId: { in: ids } },
      select: { itemId: true, quantity: true },
      take: 100,
    }),
    // Not reviewed yet (or accepted without per-line quantities): the whole requested quantity is on its way.
    db.purchaseRequestLine.groupBy({
      by: ["itemId"],
      where: {
        itemId: { in: ids },
        approvedQuantity: null,
        purchaseRequest: { companyId, warehouseId, status: { in: ["PENDING", "ACCEPTED"] } },
      },
      _sum: { quantity: true },
    }),
    // Reviewed: only what was approved and is not on an order yet. The ordered part is counted as incoming.
    db.purchaseRequestLine.groupBy({
      by: ["itemId"],
      where: {
        itemId: { in: ids },
        approvedQuantity: { not: null },
        purchaseRequest: { companyId, warehouseId, status: "ACCEPTED" },
      },
      _sum: { approvedQuantity: true, orderedQuantity: true },
    }),
    db.purchaseOrderLine.groupBy({
      by: ["itemId"],
      where: {
        itemId: { in: ids },
        purchaseOrder: {
          companyId,
          warehouseId,
          status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIALLY_RECEIVED"] },
        },
      },
      _sum: { quantity: true, receivedQuantity: true },
    }),
  ]);
  const data = page.map((item) => {
    const stock = stocks.find((x) => x.itemId === item.id)?.quantity ?? new Prisma.Decimal(0);
    const unreviewed = waiting.find((x) => x.itemId === item.id)?._sum;
    const reviewed = approved.find((x) => x.itemId === item.id)?._sum;
    const requested = new Prisma.Decimal(unreviewed?.quantity ?? 0)
      .plus(reviewed?.approvedQuantity ?? 0)
      .minus(reviewed?.orderedQuantity ?? 0);
    const order = orders.find((x) => x.itemId === item.id)?._sum;
    const incoming = (order?.quantity ?? new Prisma.Decimal(0)).minus(order?.receivedQuantity ?? 0);
    const suggested = Prisma.Decimal.max(
      0,
      item.reorderPoint.minus(stock).minus(requested).minus(incoming),
    );
    return {
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      itemNameAr: item.nameAr,
      unit: item.unit,
      onHand: stock.toFixed(4),
      target: item.reorderPoint.toFixed(4),
      requested: requested.toFixed(4),
      incoming: incoming.toFixed(4),
      suggested: suggested.toFixed(4),
    };
  });
  return {
    data,
    pageInfo: {
      hasMore: items.length > 100,
      nextCursor: items.length > 100 ? page.at(-1)!.id : null,
    },
  };
}

export class ReplenishmentService {
  constructor(private readonly prisma: PrismaClient) {}
  async list(companyId: string, warehouseId: string, cursor?: string) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: warehouseId, companyId, isActive: true },
      select: { id: true },
    });
    if (!warehouse) return null;
    return replenishmentRows(this.prisma, companyId, warehouseId, undefined, cursor);
  }
}
