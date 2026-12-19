import type { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger, TransactionClient } from "../contracts.js";
import type { PartyService } from "../parties/party.service.js";
import { PosError, type PosActor } from "./pos-errors.js";

export interface CatalogItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly category: string | null;
  readonly price: string;
  readonly priceIncludesTax: boolean;
  readonly taxRate: string;
  readonly isFavourite: boolean;
  readonly reorderPoint: string;
  readonly barcodes: readonly string[];
  // false = remove it from the till's cache.
  readonly isActive: boolean;
}

export interface Catalog {
  readonly asOf: string;
  readonly items: readonly CatalogItem[];
  readonly stock: readonly { readonly itemId: string; readonly quantity: string }[];
}

// What the till needs to work fast: items with prices, and the stock in its own warehouse.
export class PosCatalogService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  private async assignedRegister(db: TransactionClient, actor: PosActor, registerId: string) {
    const register = await db.posRegister.findFirst({ where: { id: registerId, companyId: actor.companyId, isActive: true } });
    if (!register) throw new PosError("NOT_FOUND", "Register not found");
    if (register.cashierIds.length && !register.cashierIds.includes(actor.id)) {
      throw new PosError("NOT_YOUR_REGISTER", "You are not assigned to this register");
    }
    return register;
  }

  async catalog(actor: PosActor, registerId: string, since?: Date): Promise<Catalog> {
    const { companyId } = actor;
    const asOf = new Date();
    const register = await this.assignedRegister(this.prisma, actor, registerId);
    const touched = since
      ? (await this.prisma.item.findMany({ where: { companyId, updatedAt: { gte: since } }, select: { id: true } })).map((i) => i.id)
      : [];
    // A tax code edit changes prices without touching any item, so a changed code resends everything.
    const taxChanged = since ? (await this.prisma.taxCode.count({ where: { companyId, updatedAt: { gte: since } } })) > 0 : false;
    const profiles = await this.prisma.itemSalesProfile.findMany({
      where: { companyId, ...(since && !taxChanged ? { OR: [{ updatedAt: { gte: since } }, { itemId: { in: touched } }] } : {}) },
    });
    const ids = profiles.map((p) => p.itemId);
    const [items, barcodes, taxes, stock] = await Promise.all([
      this.prisma.item.findMany({ where: { companyId, id: { in: ids } } }),
      this.prisma.itemBarcode.findMany({ where: { companyId, itemUnitId:null, itemId: { in: ids } } }),
      this.prisma.taxCode.findMany({ where: { companyId } }),
      this.prisma.itemWarehouseStock.findMany({
        where: { companyId, warehouseId: register.warehouseId, ...(since ? { updatedAt: { gte: since } } : {}) },
        select: { itemId: true, quantity: true },
      }),
    ]);
    const itemById = new Map(items.map((i) => [i.id, i]));
    const taxById = new Map(taxes.map((t) => [t.id, t]));
    const codes = new Map<string, string[]>();
    for (const b of barcodes) codes.set(b.itemId, [...(codes.get(b.itemId) ?? []), b.barcode]);
    return {
      asOf: asOf.toISOString(),
      items: profiles.flatMap((p) => {
        const item = itemById.get(p.itemId);
        const tax = taxById.get(p.taxCodeId);
        if (!item || !tax) return [];
        return [
          {
            id: item.id,
            code: item.code,
            name: item.name,
            nameAr: item.nameAr,
            category: p.category,
            price: p.price.toFixed(4),
            priceIncludesTax: p.priceIncludesTax,
            taxRate: tax.rate.toFixed(4),
            isFavourite: p.isFavourite,
            reorderPoint: item.reorderPoint.toFixed(4),
            barcodes: codes.get(item.id) ?? [],
            isActive: item.isActive && tax.isActive,
          },
        ];
      }),
      stock: stock.map((s) => ({ itemId: s.itemId, quantity: s.quantity.toFixed(4) })),
    };
  }

  async stockByWarehouse(companyId: string, itemId: string) {
    const [warehouses, stock] = await Promise.all([
      this.prisma.warehouse.findMany({ where: { companyId, isActive: true }, orderBy: { code: "asc" } }),
      this.prisma.itemWarehouseStock.findMany({ where: { companyId, itemId } }),
    ]);
    const quantity = new Map(stock.map((s) => [s.warehouseId, s.quantity.toFixed(4)]));
    return warehouses.map((w) => ({ warehouseId: w.id, name: w.name, nameAr: w.nameAr, quantity: quantity.get(w.id) ?? "0.0000" }));
  }

  // A note to the warehouse, not a stock movement.
  async requestTransfer(
    input: { readonly itemId: string; readonly fromWarehouseId: string; readonly toWarehouseId: string; readonly quantity: string },
    actor: PosActor,
    correlationId: string,
  ): Promise<{ id: string }> {
    const { companyId } = actor;
    const warehouses = await this.prisma.warehouse.count({ where: { companyId, id: { in: [input.fromWarehouseId, input.toWarehouseId] }, isActive: true } });
    const item = await this.prisma.item.findFirst({ where: { id: input.itemId, companyId } });
    if (warehouses !== 2 || !item) throw new PosError("NOT_FOUND", "Choose an item and two different warehouses");
    if (!(Number(input.quantity) > 0)) throw new PosError("INVALID_QUANTITY", "A quantity must be positive");
    const id = newId();
    await this.prisma.posTransferRequest.create({ data: { id, companyId, ...input, requestedBy: actor.id } });
    await this.audit.log({ actorId: actor.id, action: "pos_transfer.requested", entityType: "PosTransferRequest", entityId: id, after: { ...input }, correlationId });
    return { id };
  }

  async transferRequests(companyId: string) {
    const rows = await this.prisma.posTransferRequest.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 100 });
    const items = await this.prisma.item.findMany({ where: { companyId, id: { in: rows.map((r) => r.itemId) } }, select: { id: true, name: true, nameAr: true } });
    const warehouses = await this.prisma.warehouse.findMany({ where: { companyId }, select: { id: true, name: true, nameAr: true } });
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      quantity: r.quantity.toFixed(4),
      createdAt: r.createdAt.toISOString(),
      item: items.find((i) => i.id === r.itemId) ?? null,
      from: warehouses.find((w) => w.id === r.fromWarehouseId) ?? null,
      to: warehouses.find((w) => w.id === r.toWarehouseId) ?? null,
    }));
  }

  async setTransferStatus(id: string, status: "DONE" | "CANCELLED", actor: PosActor, correlationId: string): Promise<void> {
    const changed = await this.prisma.posTransferRequest.updateMany({ where: { id, companyId: actor.companyId, status: "OPEN" }, data: { status } });
    if (changed.count === 0) throw new PosError("NOT_FOUND", "No open request");
    await this.audit.log({ actorId: actor.id, action: "pos_transfer.closed", entityType: "PosTransferRequest", entityId: id, after: { status }, correlationId });
  }

  async customers(companyId: string, query: string) {
    const term = query.trim();
    const rows = await this.prisma.party.findMany({
      where: {
        companyId,
        isActive: true,
        kind: { in: ["CUSTOMER", "CUSTOMER_SUPPLIER"] },
        ...(term
          ? { OR: [{ phone: { contains: term } }, { name: { contains: term, mode: "insensitive" } }, { nameAr: { contains: term } }] }
          : {}),
      },
      orderBy: { name: "asc" },
      take: 20,
      select: { id: true, name: true, nameAr: true, phone: true },
    });
    const points = await this.prisma.posLoyaltyEntry.groupBy({
      by: ["customerId"],
      where: { companyId, customerId: { in: rows.map((r) => r.id) } },
      _sum: { points: true },
    });
    const byCustomer = new Map(points.map((p) => [p.customerId, p._sum.points?.toFixed(0) ?? "0"]));
    return rows.map((r) => ({ ...r, points: byCustomer.get(r.id) ?? "0" }));
  }

  // Name and phone are enough at the till; a phone already on file returns that customer.
  async quickCustomer(parties: PartyService, input: { readonly name: string; readonly phone: string }, actor: PosActor, correlationId: string) {
    const phone = input.phone.trim();
    const existing = phone
      ? await this.prisma.party.findFirst({ where: { companyId: actor.companyId, phone, isActive: true, kind: { in: ["CUSTOMER", "CUSTOMER_SUPPLIER"] } } })
      : null;
    if (existing) return { id: existing.id, name: existing.name, nameAr: existing.nameAr, phone: existing.phone, existed: true };
    const created = await parties.create({ name: input.name.trim(), kind: "CUSTOMER", phone }, actor, correlationId);
    return { id: created.id, name: input.name.trim(), nameAr: null, phone, existed: false };
  }

  async heldCarts(actor: PosActor, registerId: string) {
    const { companyId } = actor;
    await this.assignedRegister(this.prisma, actor, registerId);
    return this.prisma.posHeldCart.findMany({ where: { companyId, registerId }, orderBy: { createdAt: "asc" } });
  }

  async hold(input: { readonly registerId: string; readonly label: string; readonly cart: object }, actor: PosActor): Promise<{ id: string }> {
    await this.assignedRegister(this.prisma, actor, input.registerId);
    const id = newId();
    await this.prisma.posHeldCart.create({
      data: { id, companyId: actor.companyId, registerId: input.registerId, label: input.label.trim() || "—", cart: input.cart, createdBy: actor.id },
    });
    return { id };
  }

  // Taking a held cart removes it, so two tills cannot both sell it.
  async recall(actor: PosActor, id: string) {
    const { companyId } = actor;
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.posHeldCart.findFirst({ where: { id, companyId } });
      if (!row) throw new PosError("NOT_FOUND", "That held order is gone");
      await this.assignedRegister(tx, actor, row.registerId);
      if ((await tx.posHeldCart.deleteMany({ where: { id, companyId, registerId: row.registerId } })).count === 0)
        throw new PosError("NOT_FOUND", "That held order is gone");
      return row;
    });
  }
}
