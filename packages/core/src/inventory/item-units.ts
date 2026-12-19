import { Prisma } from "@erp/db";
import { newId } from "@erp/shared";

export class ItemError extends Error {
  constructor(
    readonly code:
      | "DUPLICATE_CODE"
      | "ITEM_NOT_FOUND"
      | "STOCK_ON_HAND"
      | "ITEM_GROUP"
      | "ITEM_UNIT"
      | "BARCODE_IN_USE"
      | "BASE_IN_USE",
    message: string,
  ) {
    super(message);
    this.name = "ItemError";
  }
}

export interface UnitSnapshot {
  unitName: string | null;
  unitCode: string | null;
  unitFactor: Prisma.Decimal;
}
export function snapshot({ unitName, unitCode, unitFactor }: UnitSnapshot): UnitSnapshot {
  return { unitName, unitCode, unitFactor };
}
export function baseQuantity(qty: Prisma.Decimal, unit: UnitSnapshot) {
  const value = qty.times(unit.unitFactor);
  if (!value.isFinite() || value.decimalPlaces() > 4 || value.abs().gte("1000000000000000")) {
    throw new ItemError("ITEM_UNIT", "Quantity cannot be represented in base units");
  }
  return value;
}

export async function resolveUnit(
  tx: Prisma.TransactionClient,
  companyId: string,
  itemId: string | null | undefined,
  unitName?: string | null,
  source?: UnitSnapshot,
): Promise<UnitSnapshot> {
  if (source) {
    if (unitName && source.unitName && unitName !== source.unitName)
      throw new ItemError("ITEM_UNIT", "Source unit mismatch");
    return snapshot(source);
  }
  const base = { unitName: null, unitCode: null, unitFactor: new Prisma.Decimal(1) };
  if (!itemId && !unitName) return base;
  const item =
    itemId &&
    (await tx.item.findFirst({
      where: { id: itemId, companyId },
      select: { unit: true, unitCode: true, units: { where: { name: unitName || "" } } },
    }));
  if (item) {
    if (!unitName || item.unit === unitName)
      return { ...base, unitName: item.unit, unitCode: item.unitCode };
    const pack = item.units[0];
    if (pack) return { unitName: pack.name, unitCode: pack.unitCode, unitFactor: pack.factor };
  }
  throw new ItemError("ITEM_UNIT", "Unknown item unit");
}

export interface PackInput {
  name: string;
  unitCode?: string | null;
  ratio: string;
  price?: string | null;
  barcode?: string | null;
}
export const unitsSelect = {
  orderBy: { position: "asc" },
  select: {
    name: true,
    unitCode: true,
    factor: true,
    price: true,
    barcode: { select: { barcode: true } },
  },
} as const;
export function viewUnits(
  rows: Array<{
    name: string;
    unitCode: string | null;
    factor: Prisma.Decimal;
    price: Prisma.Decimal | null;
    barcode: { barcode: string } | null;
  }>,
) {
  return rows.map((r, i) => ({
    name: r.name,
    unitCode: r.unitCode,
    price: r.price?.toFixed(4) ?? null,
    barcode: r.barcode?.barcode ?? null,
    factor: r.factor.toFixed(),
    ratio: r.factor.div(rows[i - 1]?.factor ?? 1).toFixed(),
  }));
}

// The first row is always the stock unit. Store cumulative factors, never derive them from client totals.
export function validatePacks(base: string, unitCode: string | null, packs: readonly PackInput[]) {
  const names = new Set<string>();
  let factor = new Prisma.Decimal(1);
  if (packs.length > 16 || !base.trim()) throw new ItemError("ITEM_UNIT", "Invalid unit list");
  return packs.map((row, position) => {
    const name = row.name.trim();
    const key = name.toLowerCase();
    if (
      !name ||
      names.has(key) ||
      !/^[1-9][0-9]{0,14}$/.test(row.ratio) ||
      (position === 0 ? row.ratio !== "1" || base !== name : row.ratio === "1") ||
      (row.price != null && !/^[0-9]{1,15}(?:[.][0-9]{1,4})?$/.test(row.price))
    )
      throw new ItemError("ITEM_UNIT", "Invalid conversion or price");
    names.add(key);
    factor = factor.times(row.ratio);
    if (factor.gte("1000000000000000")) throw new ItemError("ITEM_UNIT", "Conversion is too large");
    return {
      name,
      position,
      factor,
      price: row.price ?? null,
      unitCode: position === 0 ? unitCode : row.unitCode?.trim() || null,
      barcode: row.barcode?.trim(),
    };
  });
}

export async function replacePacks(
  tx: Prisma.TransactionClient,
  companyId: string,
  item: { id: string; unit: string; unitCode: string | null },
  rows: readonly PackInput[],
) {
  const units = validatePacks(item.unit, item.unitCode, rows);
  await tx.itemUnit.deleteMany({ where: { itemId: item.id, item: { companyId } } });
  for (const { barcode, ...data } of units) {
    const id = newId();
    await tx.itemUnit.create({ data: { ...data, id, itemId: item.id } });
    if (barcode) {
      try {
        await tx.itemBarcode.create({
          data: { id: newId(), companyId, itemId: item.id, itemUnitId: id, barcode },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          throw new ItemError("BARCODE_IN_USE", "Barcode in use");
        throw error;
      }
    }
  }
}
