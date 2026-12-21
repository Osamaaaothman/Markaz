import { ItemError, replacePacks, unitsSelect, viewUnits, type PackInput } from "./item-units.js";
export { ItemError } from "./item-units.js";
import { Prisma, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";
import { allocateRef } from "../reference.js";

export interface ItemSummary {
  readonly units: ReturnType<typeof viewUnits>;
  readonly groupId: string | null;
  readonly id: string;
  readonly ref: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly unit: string;
  // UN/ECE Recommendation 20 code used by ZATCA (e.g. "PCE", "KGM"). Null = not set.
  readonly unitCode: string | null;
  readonly reorderPoint: string;
  readonly isActive: boolean;
  // The id of the item's current picture (an attachment), or null. It changes whenever the picture is replaced, so
  // the screen can use it to know when to fetch the image again.
  readonly pictureId: string | null;
}

export interface ItemListPage {
  readonly data: readonly ItemSummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export interface ItemListQuery {
  readonly groupId?: string | undefined;
  readonly groupScope?: "direct" | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: string | undefined;
  readonly q?: string | undefined;
  readonly recordId?: string | undefined;
  readonly includeInactive?: "true" | "false" | undefined;
}

export interface CreateItemInput {
  readonly code: string;
  readonly name: string;
  readonly nameAr?: string | null | undefined;
  readonly unit: string;
  readonly unitCode?: string | null | undefined;
  readonly groupId?: string | null;
  readonly units?: PackInput[];
  readonly reorderPoint?: string | undefined;
}

export interface UpdateItemInput {
  readonly name?: string | undefined;
  readonly nameAr?: string | null | undefined;
  readonly unit?: string | undefined;
  readonly unitCode?: string | null | undefined;
  readonly groupId?: string | null;
  readonly units?: PackInput[];
  readonly reorderPoint?: string | undefined;
  readonly isActive?: boolean | undefined;
}

export interface ItemActor {
  readonly id: string;
  readonly companyId: string;
}

const ITEM_SELECT = {
  groupId: true,
  units: unitsSelect,
  id: true,
  ref: true,
  code: true,
  name: true,
  nameAr: true,
  unit: true,
  unitCode: true,
  reorderPoint: true,
  isActive: true,
} as const;

function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

// A stock-keeping item — master data, deactivated rather than deleted once a stock movement
// references it (docs/05-ACCOUNTING-INTEGRITY-RULES.md §4 principle extended to inventory).
export class ItemService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  // The newest picture (an ITEM attachment that was not removed) for each item, in one query.
  private async pictureIds(
    companyId: string,
    itemIds: readonly string[],
  ): Promise<Map<string, string>> {
    const rows = itemIds.length
      ? await this.prisma.attachment.findMany({
          where: { companyId, ownerType: "ITEM", ownerId: { in: [...itemIds] }, deletedAt: null },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, ownerId: true },
        })
      : [];
    const newest = new Map<string, string>();
    for (const row of rows) if (!newest.has(row.ownerId)) newest.set(row.ownerId, row.id);
    return newest;
  }

  groups(companyId: string) {
    return this.prisma.itemGroup.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, parentId: true },
    });
  }

  private async checkGroup(tx: Prisma.TransactionClient, companyId: string, id?: string | null) {
    if (id != null && !(await tx.itemGroup.findFirst({ where: { companyId, id } })))
      throw new ItemError("ITEM_GROUP", "Unknown group");
  }

  async saveGroup(
    id: string | null,
    input: { name: string; parentId?: string | null },
    actor: ItemActor,
    correlationId: string,
  ) {
    const { companyId } = actor;
    const name = input.name.trim(),
      parentId = input.parentId ?? null;
    const { before, after } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM companies WHERE id=${companyId} FOR UPDATE`;
      const groups = await tx.itemGroup.findMany({ where: { companyId } });
      const before = groups.find((g) => g.id === id);
      if (
        !name ||
        (id && !before) ||
        groups.some(
          (g) =>
            g.id !== id && g.parentId === parentId && g.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new ItemError("ITEM_GROUP", "Invalid or duplicate group");
      const byId = new Map(groups.map((g) => [g.id, g]));
      for (let cursor: string | null = parentId; cursor !== null;) {
        const group = byId.get(cursor);
        if (!group || cursor === id) throw new ItemError("ITEM_GROUP", "Invalid parent");
        cursor = group.parentId;
      }
      const after = id
        ? await tx.itemGroup.update({ where: { id, companyId }, data: { name, parentId } })
        : await tx.itemGroup.create({ data: { id: newId(), companyId, name, parentId } });
      return { before, after };
    });
    await this.audit.log({
      actorId: actor.id,
      action: id ? "item.group.updated" : "item.group.created",
      entityType: "ItemGroup",
      entityId: after.id,
      ...(before ? { before } : {}),
      after,
      correlationId,
    });
    return after;
  }

  private async itemFilter(companyId: string, query: ItemListQuery): Promise<Prisma.ItemWhereInput> {
    const q = query.q?.trim();
    const direct = query.groupScope === "direct";
    const groups = q || (query.groupId && !direct) ? await this.groups(companyId) : [];
    const descendants = (roots: string[]) => {
      const ids = new Set(roots);
      const children = new Map<string, string[]>();
      for (const g of groups)
        if (g.parentId) {
          const list = children.get(g.parentId) ?? [];
          list.push(g.id);
          children.set(g.parentId, list);
        }
      for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child);
      return [...ids];
    };
    const where: Prisma.ItemWhereInput = { companyId };
    if (direct) where.groupId = query.groupId ?? null;
    else if (query.groupId) where.groupId = { in: descendants([query.groupId]) };
    if (query.recordId) where.id = query.recordId;
    if (query.includeInactive !== "true") where.isActive = true;
    if (q) {
      const search = q.toLowerCase();
      const matched = groups.filter((g) => g.name.toLowerCase().includes(search)).map((g) => g.id);
      where.OR = [
        { groupId: { in: descendants(matched) } },
        { units: { some: { barcode: { barcode: q, companyId } } } },
        { code: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        { nameAr: { contains: q, mode: "insensitive" } },
        { ref: { contains: q, mode: "insensitive" } },
      ];
    }
    return where;
  }

  // Each matching item contributes exactly once. Count rows, including those with a null group.
  async groupCounts(companyId: string, query: Pick<ItemListQuery, "q" | "includeInactive">) {
    const counts = await this.prisma.item.groupBy({
      by: ["groupId"],
      where: await this.itemFilter(companyId, query),
      _count: { _all: true },
    });
    return counts.map(({ groupId, _count }) => ({ groupId, count: _count._all }));
  }

  async list(companyId: string, query: ItemListQuery): Promise<ItemListPage> {
    const limit = Math.min(Math.max(Number.parseInt(query.limit ?? "50", 10) || 50, 1), 100);
    const items = await this.prisma.item.findMany({
      where: await this.itemFilter(companyId, query),
      select: ITEM_SELECT,
      orderBy: [{ code: "asc" }, { id: "asc" }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = items.length > limit;
    const page = hasMore ? items.slice(0, limit) : items;
    const pictures = await this.pictureIds(
      companyId,
      page.map((i) => i.id),
    );
    return {
      data: page.map((i) => ({
        ...i,
        units: viewUnits(i.units),
        reorderPoint: i.reorderPoint.toFixed(4),
        pictureId: pictures.get(i.id) ?? null,
      })),
      pageInfo: { hasMore, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null },
    };
  }

  async create(
    input: CreateItemInput,
    actor: ItemActor,
    correlationId: string,
  ): Promise<ItemSummary> {
    const duplicate = await this.prisma.item.findUnique({
      where: { companyId_code: { companyId: actor.companyId, code: input.code } },
      select: { id: true },
    });
    if (duplicate) throw new ItemError("DUPLICATE_CODE", "An item with this code already exists");

    const id = newId();
    const item = await this.prisma.$transaction(async (tx) => {
      const ref = await allocateRef(tx, actor.companyId, "item");
      await this.checkGroup(tx, actor.companyId, input.groupId);
      const created = await tx.item.create({
        data: {
          id,
          ref,
          companyId: actor.companyId,
          code: input.code,
          name: input.name,
          nameAr: blankToNull(input.nameAr),
          unit: input.unit.trim(),
          groupId: input.groupId ?? null,
          unitCode: input.unitCode?.trim() || null,
          reorderPoint: input.reorderPoint ?? "0",
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        select: ITEM_SELECT,
      });
      if (!created.unit) throw new ItemError("ITEM_UNIT", "Missing base unit");
      if (!input.units?.length) return created;
      await replacePacks(tx, actor.companyId, created, input.units);
      return tx.item.findFirstOrThrow({
        where: { id, companyId: actor.companyId },
        select: ITEM_SELECT,
      });
    });

    const result = {
      ...item,
      units: viewUnits(item.units),
      reorderPoint: item.reorderPoint.toFixed(4),
      pictureId: null,
    };
    await this.audit.log({
      actorId: actor.id,
      action: "item.created",
      entityType: "Item",
      entityId: id,
      after: result,
      correlationId,
    });
    return result;
  }

  async update(
    id: string,
    input: UpdateItemInput,
    actor: ItemActor,
    correlationId: string,
  ): Promise<ItemSummary> {
    const before = await this.prisma.item.findFirst({
      where: { id, companyId: actor.companyId },
      select: ITEM_SELECT,
    });
    if (!before) throw new ItemError("ITEM_NOT_FOUND", "Item not found");
    // A stopped item takes no new documents, so whatever stock it still holds could never be moved out.
    if (input.isActive === false && before.isActive) {
      const held = await this.prisma.itemWarehouseStock.count({
        where: { companyId: actor.companyId, itemId: id, quantity: { not: 0 } },
      });
      if (held > 0)
        throw new ItemError(
          "STOCK_ON_HAND",
          "This item still holds stock; move the stock out before stopping it",
        );
    }

    const after = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM items WHERE id=${id} AND company_id=${actor.companyId} FOR UPDATE`;
      await this.checkGroup(tx, actor.companyId, input.groupId);
      if (input.unit !== undefined && input.unit.trim() !== before.unit) {
        const used = await tx.item.count({
          where: {
            id,
            companyId: actor.companyId,
            OR: [
              { stockMovements: { some: {} } },
              { purchaseOrderLines: { some: {} } },
              { purchaseRequestLines: { some: {} } },
              { quotationLines: { some: {} } },
              { salesOrderLines: { some: {} } },
              { salesInvoiceLines: { some: {} } },
              { stockCountLines: { some: {} } },
            ],
          },
        });
        if (used || !input.unit.trim() || (before.units.length && !input.units))
          throw new ItemError("BASE_IN_USE", "Base unit in use");
      }
      const changed = await tx.item.update({
        where: { id, companyId: actor.companyId },
        data: {
          ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.nameAr !== undefined ? { nameAr: blankToNull(input.nameAr) } : {}),
          ...(input.unit !== undefined ? { unit: input.unit.trim() } : {}),
          ...(input.unitCode !== undefined ? { unitCode: input.unitCode?.trim() || null } : {}),
          ...(input.reorderPoint !== undefined ? { reorderPoint: input.reorderPoint } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
        select: ITEM_SELECT,
      });

      if (!input.units) return changed;
      await replacePacks(tx, actor.companyId, changed, input.units);
      return tx.item.findFirstOrThrow({
        where: { id, companyId: actor.companyId },
        select: ITEM_SELECT,
      });
    });
    const pictures = await this.pictureIds(actor.companyId, [id]);
    const result = {
      ...after,
      units: viewUnits(after.units),
      reorderPoint: after.reorderPoint.toFixed(4),
      pictureId: pictures.get(id) ?? null,
    };
    await this.audit.log({
      actorId: actor.id,
      action: "item.updated",
      entityType: "Item",
      entityId: id,
      before: {
        ...before,
        units: viewUnits(before.units),
        reorderPoint: before.reorderPoint.toFixed(4),
        pictureId: result.pictureId,
      },
      after: result,
      correlationId,
    });
    return result;
  }
}
