import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { ItemService } from "./item.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Item group browsing — real PostgreSQL", () => {
  const db = new PrismaClient();
  const items = new ItemService(db, new PrismaAuditLogger(db));
  const companyId = newId();
  const actor = { id: "tester", companyId };
  const other = { id: "other", companyId: newId() };
  let parentId: string;
  let childId: string;

  beforeAll(async () => {
    for (const { companyId: id } of [actor, other]) {
      await db.company.create({ data: { id, name: `Catalog ${id}`, defaultCurrency: "SAR" } });
    }
    parentId = (await items.saveGroup(null, { name: "Electrical" }, actor, newId())).id;
    childId = (await items.saveGroup(null, { name: "Cables", parentId }, actor, newId())).id;
    const unit = "PCS";
    await items.create({ code: "A", name: "Reel", unit, groupId: parentId }, actor, newId());
    await items.create({ code: "B", name: "Plug", unit, groupId: parentId }, actor, newId());
    await items.create(
      {
        code: "C",
        name: "Wire",
        unit,
        groupId: childId,
        units: [{ name: unit, ratio: "1", barcode: "6281234567890" }],
      },
      actor,
      newId(),
    );
    const old = await items.create(
      { code: "D", name: "Old wire", unit, groupId: childId },
      actor,
      newId(),
    );
    await items.update(old.id, { isActive: false }, actor, newId());
    await items.create({ code: "E", name: "Box", unit }, actor, newId());
    await items.create({ code: "F", name: "Box", unit }, other, newId());
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("counts each active item once and keeps ungrouped stock company-scoped", async () => {
    const result = await items.groupCounts(companyId, {});
    expect(result).toHaveLength(3);
    expect(result).toEqual(
      expect.arrayContaining([
        { groupId: parentId, count: 2 },
        { groupId: childId, count: 1 },
        { groupId: null, count: 1 },
      ]),
    );
    const page = await items.list(companyId, { groupScope: "direct" });
    expect(page.data.map((r) => r.code)).toEqual(["E"]);
    expect(await items.groupCounts(other.companyId, { q: "Wire" })).toEqual([]);
    expect(
      (await items.list(other.companyId, { groupId: parentId, groupScope: "direct" })).data,
    ).toEqual([]);
  });

  it("paginates direct items separately and preserves subtree filtering by default", async () => {
    const query = { groupId: parentId, groupScope: "direct", limit: "1" } as const;
    const first = await items.list(companyId, query);
    expect(first.data.map((r) => r.code)).toEqual(["A"]);
    expect(first.pageInfo.hasMore).toBe(true);
    const second = await items.list(companyId, { ...query, cursor: first.pageInfo.nextCursor! });
    expect(second.data.map((r) => r.code)).toEqual(["B"]);
    expect(second.pageInfo.hasMore).toBe(false);
    const tree = await items.list(companyId, { groupId: parentId });
    expect(tree.data.map((r) => r.code)).toEqual(["A", "B", "C"]);
  });

  it("matches parent names, exact barcodes and activity consistently across counts and lists", async () => {
    const byName = await items.groupCounts(companyId, { q: " electrical " });
    expect(byName).toHaveLength(2);
    expect(byName).toContainEqual({ groupId: parentId, count: 2 });
    expect(byName).toContainEqual({ groupId: childId, count: 1 });
    const barcode = "6281234567890";
    expect(await items.groupCounts(companyId, { q: barcode })).toEqual([
      { groupId: childId, count: 1 },
    ]);
    expect(await items.groupCounts(companyId, { q: barcode.slice(0, -1) })).toEqual([]);
    const query = { q: "wire", includeInactive: "true" } as const;
    expect(await items.groupCounts(companyId, query)).toEqual([{ groupId: childId, count: 2 }]);
    const page = await items.list(companyId, { ...query, groupScope: "direct", groupId: childId });
    expect(page.data.map((r) => r.code)).toEqual(["C", "D"]);
  });
});
