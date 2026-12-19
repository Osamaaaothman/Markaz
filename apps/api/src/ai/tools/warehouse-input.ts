import type { PrismaClient } from "@erp/db";
import { z } from "zod";

export const warehouseRef = z.string().trim().min(1).max(200).describe(
  "The exact active warehouse code, id or unique Arabic/English name. Use inventory_warehouses to verify an unknown or ambiguous name. Never invent a code.",
);

// Resolve the same selector again on execution. An invalid explicit selector
// must never degrade into 'use the only warehouse', or a fuzzy first match.
export async function activeWarehouse(db: PrismaClient, companyId: string, ref?: string) {
  const value = ref?.trim();
  const select = { id: true, code: true, name: true, nameAr: true };
  const where = { companyId, isActive: true };
  const exact = { equals: value ?? "", mode: "insensitive" as const };
  const rows = await db.warehouse.findMany({
    where: {
      ...where,
      ...(ref !== undefined ? { OR: [{ id: value ?? "" }, { code: exact }, { name: exact }, { nameAr: exact }] } : {}),
    },
    select,
    take: 2,
  });
  if (rows.length > 1) {
    throw Object.assign(new Error("Multiple active warehouses match. Use inventory_warehouses and ask which exact code to use."), { code: "WAREHOUSE_REQUIRED" });
  }
  if (!rows[0] || (ref !== undefined && !value)) {
    throw Object.assign(new Error("No matching active warehouse. Check inventory_warehouses before correcting this card."), { code: "WAREHOUSE_NOT_FOUND" });
  }
  return rows[0];
}
