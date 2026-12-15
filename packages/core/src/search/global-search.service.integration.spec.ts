import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaPermissionService } from "../identity/permission.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PartyService } from "../parties/party.service.js";
import { GlobalSearchService } from "./global-search.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("global search", () => {
  const prisma = new PrismaClient();
  const companyId = newId();
  const other = newId();
  const actor = newId();
  const roleId = newId();
  const service = new GlobalSearchService(prisma, new PrismaPermissionService(prisma));
  const parties = new PartyService(prisma, new PrismaAuditLogger(prisma));
  const grant = async (code: string) => {
    const permission = await prisma.permission.upsert({ where: { code }, create: { id: newId(), code }, update: {} });
    await prisma.rolePermission.create({ data: { roleId, permissionId: permission.id } });
  };

  beforeAll(async () => {
    for (const id of [companyId, other]) {
      await prisma.company.create({ data: { id, name: "Search " + id, defaultCurrency: "SAR" } });
      await prisma.party.createMany({
        data: Array.from({ length: 7 }, (_, index) => ({
          id: newId(),
          companyId: id,
          ref: "PRT-" + index,
          name: "Sample " + index,
          nameAr: "تجربة " + index,
          kind: "CUSTOMER",
        })),
      });
    }
    await prisma.user.create({
      data: { id: actor, companyId, ref: "USR-1", email: actor + "@example.invalid", passwordHash: newId() },
    });
    await prisma.role.create({ data: { id: roleId, companyId, name: "Search viewer", ref: "ROL-1" } });
    await prisma.userRole.create({ data: { userId: actor, roleId } });
    await grant("party:read");
    await grant("account:read");
    await prisma.item.create({
      data: { id: newId(), companyId, ref: "IT-1", code: "IT-1", unit: "ea", name: "Sample item" },
    });
    await prisma.account.createMany({
      data: [true, false].map((isPostable) => ({
        id: newId(),
        companyId,
        ref: "ACC-" + Number(isPostable),
        code: "101" + Number(isPostable),
        name: "Sample cash",
        type: "ASSET",
        normalBalance: "DEBIT",
        isPostable,
      })),
    });
  }, 30000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("limits each kind, handles Arabic, and resolves an exact hit only inside its company", async () => {
    const matches = await service.search(companyId, actor, "  تجربة ");
    expect(matches).toHaveLength(5);
    expect(matches[0]).toMatchObject({ kind: "party", partyKind: "CUSTOMER", titleAr: "PRT-0 · تجربة 0" });
    const recordId = matches[0]!.id;
    expect((await parties.list(companyId, { recordId })).data.map((row) => row.id)).toEqual([recordId]);
    expect((await parties.list(other, { recordId })).data).toEqual([]);
  });

  it("rejects cross-company scope, unknown actors, wildcard enumeration and short terms", async () => {
    expect(await service.search(other, actor, "Sample")).toEqual([]);
    expect(await service.search(companyId, newId(), "Sample")).toEqual([]);
    for (const q of ["  S ", "%%", "__"]) expect(await service.search(companyId, actor, q)).toEqual([]);
  });

  it("requires ledger permission, skips groups and never returns denied items", async () => {
    expect(await service.search(companyId, actor, "cash")).toEqual([]);
    await grant("journal_entry:read");
    const hits = await service.search(companyId, actor, "sAMple");
    expect(hits.filter((hit) => hit.kind === "account").map((hit) => hit.title)).toEqual(["1011 · Sample cash"]);
    expect(hits.some((hit) => hit.kind === "item")).toBe(false);
  });
});
