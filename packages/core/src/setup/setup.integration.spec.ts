import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { ChartOfAccountsService, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { WarehouseService } from "../inventory/warehouse.service.js";
import { PartyService } from "../parties/party.service.js";
import { PosSetupService } from "../pos/register.service.js";
import { MappingSuggestionService } from "./mapping-suggestions.js";
import { MODULE_MAPPINGS } from "./module-readiness.js";
import { SetupStatusService } from "./setup-status.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("First-run setup — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const mappings = new AccountMappingService(prisma, audit);
  const chart = new ChartOfAccountsService(prisma, audit);
  const suggestions = new MappingSuggestionService(prisma, mappings, chart);
  const status = new SetupStatusService(prisma);
  const cid = (): string => newId();

  async function company() {
    const companyId = newId();
    const actor = { id: "setup-clerk", companyId };
    await prisma.company.create({ data: { id: companyId, name: `Setup ${companyId}`, defaultCurrency: "SAR" } });
    const make = async (code: string, type: AccountType, isPostable: boolean, parentId?: string): Promise<string> =>
      (await chart.create({ code, name: `Account ${code}`, type, isPostable, parentId }, actor, cid())).id;
    // A fragment of the seeded chart: the inventory folder under its parents, one postable GRN account, the employees' dues folder.
    const r1 = await make("1", "ASSET", false);
    const c11 = await make("11", "ASSET", false, r1);
    const g11108 = await make("11108", "ASSET", false, c11);
    await make("1110801", "ASSET", false, g11108);
    const r2 = await make("2", "LIABILITY", false);
    const c21 = await make("21", "LIABILITY", false, r2);
    const g21111 = await make("21111", "LIABILITY", false, c21);
    await make("2111102", "LIABILITY", false, g21111);
    await make("2110602", "LIABILITY", true, c21);
    return { companyId, actor, make };
  }

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("proposes mappings from the chart: create under a folder, map an existing account, map a folder; nothing for a chart without them", async () => {
    const { companyId } = await company();
    const found = await suggestions.suggestions(companyId);
    const by = (key: string) => found.find((s) => s.key === key);
    expect(by("INVENTORY")).toMatchObject({ action: "CREATE_UNDER", folderCode: "1110801", accountCode: "111080101" });
    expect(by("GRNI")).toMatchObject({ action: "MAP_EXISTING", accountCode: "2110602" });
    expect(by("EMPLOYEE_EOSB_PARENT")).toMatchObject({ action: "MAP_FOLDER", folderCode: "2111102" });
    expect(by("ACCOUNTS_PAYABLE")).toBeUndefined(); // its folder is not in this chart
    expect(by("COST_OF_GOODS_SOLD")).toBeUndefined(); // its folder is not in this chart either

    const empty = newId();
    await prisma.company.create({ data: { id: empty, name: `Empty ${empty}`, defaultCurrency: "SAR" } });
    expect(await suggestions.suggestions(empty)).toHaveLength(0);
  });

  it("applies the chosen proposals: creates the account under its folder, maps it, and stops proposing what is done", async () => {
    const { companyId, actor } = await company();
    const results = await suggestions.apply(["INVENTORY", "GRNI", "EMPLOYEE_EOSB_PARENT"], actor, cid());
    expect(results.map((r) => r.status)).toEqual(["APPLIED", "APPLIED", "APPLIED"]);

    const entries = await mappings.list(companyId);
    const inventory = entries.find((e) => e.key === "INVENTORY")!;
    expect(inventory.accountCode).toBe("111080101");
    const created = await prisma.account.findFirstOrThrow({ where: { companyId, code: "111080101" }, include: { parent: true } });
    expect(created).toMatchObject({ type: "ASSET", isPostable: true, isActive: true });
    expect(created.parent!.code).toBe("1110801");
    expect(entries.find((e) => e.key === "GRNI")!.accountCode).toBe("2110602");
    expect(entries.find((e) => e.key === "EMPLOYEE_EOSB_PARENT")!.accountCode).toBe("2111102");
    expect(await prisma.auditLog.count({ where: { entityId: created.id, action: "account.created" } })).toBe(1);

    const after = (await suggestions.suggestions(companyId)).map((s) => s.key);
    expect(after).not.toContain("INVENTORY");
    expect(after).not.toContain("GRNI");
    const again = await suggestions.apply(["INVENTORY"], actor, cid());
    expect(again[0]).toMatchObject({ status: "SKIPPED", reason: "NO_LONGER_APPLICABLE" });
    expect(await prisma.account.count({ where: { companyId, code: { startsWith: "11108010" } } })).toBe(1); // no second account was made
  });

  it("never proposes for or touches another company", async () => {
    const mine = await company();
    const theirs = await company();
    await suggestions.apply(["INVENTORY"], mine.actor, cid());
    expect((await suggestions.suggestions(theirs.companyId)).map((s) => s.key)).toContain("INVENTORY");
    expect(await prisma.accountMapping.count({ where: { companyId: theirs.companyId } })).toBe(0);
  });

  it("recognizes only the current company's active logo attachment", async () => {
    const mine = await company();
    const theirs = await company();
    const addLogo = (companyId: string) => prisma.attachment.create({ data: {
      id: newId(), companyId, ownerType: "COMPANY", ownerId: companyId,
      visibility: "PRIVATE", originalName: "logo.png", contentType: "image/png",
      sizeBytes: 1, sha256: "a".repeat(64), storageProvider: "LOCAL",
      storageKey: newId(), createdBy: "setup-clerk",
    } });
    await addLogo(theirs.companyId);
    const hasLogo = async () => (await status.status(mine.companyId)).steps.find((s) => s.key === "COMPANY_LOGO")?.done;
    expect(await hasLogo()).toBe(false);
    const logo = await addLogo(mine.companyId);
    expect(await hasLogo()).toBe(true);
    await prisma.attachment.update({ where: { id: logo.id }, data: { deletedAt: new Date(), deletedBy: mine.actor.id } });
    expect(await hasLogo()).toBe(false);
  });

  it("reports how far the set-up is, and what is required", async () => {
    const { companyId, actor } = await company();
    const before = await status.status(companyId);
    expect(before.requiredDone).toBe(false);
    expect(before.steps.find((s) => s.key === "ACCOUNT_MAPPINGS")).toMatchObject({ required: true, done: false, progress: { done: 0 } });
    expect(before.steps.find((s) => s.key === "WAREHOUSE")?.done).toBe(false);

    await suggestions.apply(["INVENTORY", "GRNI"], actor, cid());
    await new WarehouseService(prisma, audit).create({ code: "MAIN", name: "Main" }, actor, cid());
    const after = await status.status(companyId);
    expect(after.steps.find((s) => s.key === "ACCOUNT_MAPPINGS")?.progress?.done).toBe(2);
    expect(after.steps.find((s) => s.key === "WAREHOUSE")?.done).toBe(true);
    expect(after.steps.find((s) => s.key === "EMPLOYEE_FOLDERS")).toMatchObject({ required: false, done: false });
    expect(after.requiredDone).toBe(false); // mappings and tax codes are still missing
  });

  it("reports a missing variance account for active tills only, without choosing an account or blocking global setup", async () => {
    const { companyId, actor, make } = await company();
    const other = await company();
    const progress = async () => (await status.status(companyId)).steps.find((s) => s.key === "ACCOUNT_MAPPINGS")!.progress;
    const pos = async (id: string) => (await status.readiness(id)).modules.find((m) => m.module === "POS");
    expect(await pos(companyId)).toBeUndefined();
    const warehouse = await new WarehouseService(prisma, audit).create({ code: "STORE", name: "Store" }, actor, cid());
    const customer = await new PartyService(prisma, audit).create({ name: "Walk-in", kind: "CUSTOMER" }, actor, cid());
    const cash = await make("11000", "ASSET", false);
    await mappings.set("CASH_ACCOUNTS_PARENT", cash, actor, cid());
    const before = await progress();
    const tills = new PosSetupService(prisma, audit);
    const input = {
      code: "T1", name: "Till", warehouseId: warehouse.id, walkInCustomerId: customer.id,
      drawerAccountId: await make("11001", "ASSET", true, cash), safeAccountId: await make("11002", "ASSET", true, cash),
    };
    const register = await tills.saveRegister(null, input, actor, cid());
    expect((await pos(companyId))?.missingMappings).toContain("POS_CASH_OVER_SHORT");
    expect(await pos(other.companyId)).toBeUndefined();
    expect((await suggestions.suggestions(companyId)).map((s) => s.key)).not.toContain("POS_CASH_OVER_SHORT");
    await mappings.set("POS_CASH_OVER_SHORT", await make("5900", "EXPENSE", true), actor, cid());
    expect((await pos(companyId))?.missingMappings).not.toContain("POS_CASH_OVER_SHORT");
    expect(await progress()).toEqual(before);
    await tills.saveRegister(register.id, { ...input, isActive: false }, actor, cid());
    expect(await pos(companyId)).toBeUndefined();
  });

  it("does not propose an asset account with an incompatible type, balance or posting status", async () => {
    const { companyId, actor, make } = await company();
    await make("4910203", "REVENUE", true);
    await make("4910204", "EXPENSE", false);
    const clearing = await make("1112002", "ASSET", true);
    await chart.update(clearing, { isContra: true }, actor, cid());
    const proposed = (await suggestions.suggestions(companyId)).map((s) => s.key);
    expect(MODULE_MAPPINGS.FIXED_ASSETS.filter((key) => proposed.includes(key))).toEqual([]);
  });

  it("on the seeded chart proposes every account a module needs, so applying them all makes every module's mappings ready", async () => {
    const companyId = newId();
    const actor = { id: "setup-clerk", companyId };
    await prisma.company.create({ data: { id: companyId, name: `Template ${companyId}`, defaultCurrency: "SAR" } });
    const template = (JSON.parse(readFileSync(join(process.cwd(), "../db/prisma/coa-template.json"), "utf8")) as { accounts: { code: string; name: string; type: string; normalBalance: string; isPostable: boolean; parentCode?: string }[] }).accounts;
    const ids = new Map<string, string>();
    for (const entry of template) ids.set(entry.code, newId());
    await prisma.account.createMany({
      data: template.map((e) => ({ id: ids.get(e.code)!, ref: `T-${e.code}-${companyId.slice(-6)}`, companyId, code: e.code, name: e.name, type: e.type, normalBalance: e.normalBalance, isPostable: e.isPostable, parentId: e.parentCode ? ids.get(e.parentCode)! : null })),
    });
    const needed = [...new Set(Object.values(MODULE_MAPPINGS).flat())];

    const before = await status.readiness(companyId);
    expect(before.ready).toBe(false);
    expect(before.modules.find((m) => m.module === "FIXED_ASSETS")?.missingMappings).toEqual(MODULE_MAPPINGS.FIXED_ASSETS);
    const plans = await suggestions.suggestions(companyId);
    expect(plans.filter((s) => s.key.startsWith("FIXED_ASSET_") || s.key === "OPENING_BALANCE_EQUITY").map((s) => [s.key, s.action, s.accountCode])).toEqual([
      ["FIXED_ASSET_DISPOSAL_LOSS", "MAP_EXISTING", "4910203"],
      ["FIXED_ASSET_DISPOSAL_GAIN", "MAP_EXISTING", "4910103"],
      ["FIXED_ASSET_IMPAIRMENT_LOSS", "MAP_EXISTING", "4910204"],
      ["FIXED_ASSET_SALE_CLEARING", "MAP_EXISTING", "1112002"],
      ["OPENING_BALANCE_EQUITY", "MAP_EXISTING", "3510102"],
    ]);
    expect(await prisma.accountMapping.count({ where: { companyId } })).toBe(0);
    const proposed = plans.map((s) => s.key);
    expect(needed.filter((k) => !proposed.includes(k))).toEqual([]);
    const assetKeys = new Set<string>(MODULE_MAPPINGS.FIXED_ASSETS);
    const results = await suggestions.apply(proposed.filter((k) => !assetKeys.has(k)), actor, cid());
    expect(results.filter((r) => r.status !== "APPLIED")).toEqual([]);
    expect((await status.status(companyId)).steps.find((s) => s.key === "ACCOUNT_MAPPINGS")?.done).toBe(true);
    const assets = await suggestions.apply(MODULE_MAPPINGS.FIXED_ASSETS, actor, cid());
    expect(assets.filter((r) => r.status !== "APPLIED")).toEqual([]);

    const after = await status.readiness(companyId);
    expect(after.modules.flatMap((m) => m.missingMappings)).toEqual([]);
    expect(after.modules.find((m) => m.module === "FIXED_ASSETS")?.missingRequirements).toEqual(["ASSET_CATEGORY"]);
  }, 120_000);
});
