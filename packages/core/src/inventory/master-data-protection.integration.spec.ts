import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { ItemService } from "./item.service.js";
import { WarehouseService } from "./warehouse.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Stopping master data that is still in use — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const items = new ItemService(prisma, audit);
  const warehouses = new WarehouseService(prisma, audit);
  const companyId = newId();
  const actor = { id: "tester", companyId };

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Protect ${companyId}`, defaultCurrency: "SAR" } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("refuses to stop an item or warehouse that holds stock, and allows it once empty", async () => {
    const item = await items.create({ code: "P1", name: "Pipe", unit: "pcs" }, actor, newId());
    const warehouse = await warehouses.create({ code: "W1", name: "Main" }, actor, newId());
    const stock = await prisma.itemWarehouseStock.create({ data: { id: newId(), companyId, itemId: item.id, warehouseId: warehouse.id, quantity: "5", value: "50" } });

    await expect(items.update(item.id, { isActive: false }, actor, newId())).rejects.toMatchObject({ code: "STOCK_ON_HAND" });
    await expect(warehouses.update(warehouse.id, { isActive: false }, actor, newId())).rejects.toMatchObject({ code: "STOCK_ON_HAND" });
    // Renaming a record that holds stock stays allowed.
    await expect(items.update(item.id, { name: "Steel pipe" }, actor, newId())).resolves.toMatchObject({ isActive: true });

    await prisma.itemWarehouseStock.update({ where: { id: stock.id }, data: { quantity: "0", value: "0" } });
    await expect(items.update(item.id, { isActive: false }, actor, newId())).resolves.toMatchObject({ isActive: false });
    await expect(warehouses.update(warehouse.id, { isActive: false }, actor, newId())).resolves.toMatchObject({ isActive: false });
  });
});
