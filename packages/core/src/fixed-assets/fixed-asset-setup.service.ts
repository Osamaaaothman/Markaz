import type { PrismaClient } from "@erp/db";
import type { IAuditLogger } from "../contracts.js";
import { suggestNextChildCode } from "../accounting/account-code.js";
import { ChartOfAccountsService, normalBalanceFor, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { AccountMappingService, type AccountMappingKey } from "../inventory/account-mapping.service.js";
import { AssetCategoryService } from "./asset-category.service.js";
import { FixedAssetError, type FixedAssetActor } from "./fixed-asset-common.js";

// The "set up fixed assets" step and the readiness check that says what is still missing.
// REVIEW: the account codes and names, the category list and the proposed useful lives are the developer's proposal, not an
// accounting or tax rule. The user edits the lives before applying; the accountant confirms them.

interface AccountSpec {
  readonly code: string;
  readonly parentCode: string;
  readonly name: string;
  readonly nameAr: string;
  readonly type: AccountType;
  readonly isContra: boolean;
}

interface ClassSpec {
  readonly key: string;
  readonly prefix: string;
  readonly name: string;
  readonly nameAr: string;
  readonly isDepreciable: boolean;
  readonly usefulLifeMonths: number | null;
  readonly cost: AccountSpec;
  readonly accumulated: AccountSpec | null;
  readonly expense: AccountSpec | null;
}

const cost = (code: string, parentCode: string, name: string, nameAr: string): AccountSpec => ({ code, parentCode, name, nameAr, type: "ASSET", isContra: false });
const accumulated = (suffix: string, name: string, nameAr: string): AccountSpec => ({ code: `12102${suffix}`, parentCode: "12102", name: `Accumulated Depreciation - ${name}`, nameAr: `مجمع إهلاك ${nameAr}`, type: "ASSET", isContra: true });
const expense = (suffix: string, name: string, nameAr: string): AccountSpec => ({ code: `61109${suffix}`, parentCode: "61109", name: `Depreciation Expense - ${name}`, nameAr: `مصروف إهلاك ${nameAr}`, type: "EXPENSE", isContra: false });

function depreciable(key: string, prefix: string, name: string, nameAr: string, months: number, suffix: string, costSpec: AccountSpec): ClassSpec {
  return { key, prefix, name, nameAr, isDepreciable: true, usefulLifeMonths: months, cost: costSpec, accumulated: accumulated(suffix, name, nameAr), expense: expense(suffix, name, nameAr) };
}

export const FIXED_ASSET_CLASSES: readonly ClassSpec[] = [
  { key: "LAND", prefix: "LND", name: "Land", nameAr: "الأراضي", isDepreciable: false, usefulLifeMonths: null, cost: cost("121010101", "1210101", "Land - Cost", "الأراضي - التكلفة"), accumulated: null, expense: null },
  depreciable("BUILDINGS", "BLD", "Buildings", "المباني", 300, "01", cost("1210102", "12101", "Buildings", "المباني")),
  depreciable("VEHICLES", "VEH", "Vehicles", "السيارات", 60, "02", cost("1210109", "12101", "Vehicles", "السيارات")),
  depreciable("FURNITURE", "FUR", "Furniture", "الأثاث", 120, "03", cost("121010301", "1210103", "Furniture - Cost", "الأثاث - التكلفة")),
  depreciable("COMPUTERS", "COM", "Computers", "أجهزة الحاسب", 48, "04", cost("121010701", "1210107", "Computers & IT Equipment", "أجهزة الحاسب وتقنية المعلومات")),
  depreciable("MACHINERY", "MCH", "Machinery", "الآلات", 120, "05", cost("121010401", "1210104", "Machinery - Cost", "الآلات - التكلفة")),
];

const MAPPING_SPECS: readonly { readonly key: AccountMappingKey; readonly account: AccountSpec }[] = [
  { key: "FIXED_ASSET_DISPOSAL_LOSS", account: { code: "4910203", parentCode: "49102", name: "Loss on Disposal of Fixed Assets", nameAr: "خسائر استبعاد الأصول الثابتة", type: "EXPENSE", isContra: false } },
  { key: "FIXED_ASSET_DISPOSAL_GAIN", account: { code: "4910103", parentCode: "49101", name: "Gain on Disposal of Fixed Assets", nameAr: "أرباح استبعاد الأصول الثابتة", type: "REVENUE", isContra: false } },
  { key: "FIXED_ASSET_IMPAIRMENT_LOSS", account: { code: "4910204", parentCode: "49102", name: "Impairment Loss on Fixed Assets", nameAr: "خسائر انخفاض قيمة الأصول الثابتة", type: "EXPENSE", isContra: false } },
  { key: "FIXED_ASSET_SALE_CLEARING", account: { code: "1112002", parentCode: "11120", name: "Fixed Asset Sale Clearing", nameAr: "حساب وسيط بيع الأصول الثابتة", type: "ASSET", isContra: false } },
  { key: "OPENING_BALANCE_EQUITY", account: { code: "3510102", parentCode: "35101", name: "Opening Balance Equity", nameAr: "حقوق ملكية الأرصدة الافتتاحية", type: "EQUITY", isContra: false } },
];

export type SetupAccountRole = "COST" | "ACCUMULATED" | "EXPENSE";

export interface SetupAccountPlan {
  readonly action: "CREATE" | "REUSE";
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
}

export interface SetupClassPlan {
  readonly key: string;
  readonly name: string;
  readonly nameAr: string;
  readonly numberPrefix: string;
  readonly isDepreciable: boolean;
  readonly usefulLifeMonths: number | null;
  // True when a category with this code or number prefix is already there: nothing is created for it.
  readonly categoryExists: boolean;
  readonly accounts: readonly (SetupAccountPlan & { readonly role: SetupAccountRole })[];
}

export interface SetupPlan {
  readonly classes: readonly SetupClassPlan[];
  readonly mappings: readonly (SetupAccountPlan & { readonly key: AccountMappingKey; readonly alreadyMapped: boolean })[];
}

export interface SetupSelection {
  readonly key: string;
  readonly usefulLifeMonths?: number | null;
}

export type ReadinessKey = "COST_ACCOUNTS" | "CONTRA_ACCOUNTS" | "EXPENSE_ACCOUNTS" | "FIXED_ASSET_DISPOSAL_LOSS" | "FIXED_ASSET_DISPOSAL_GAIN" | "FIXED_ASSET_SALE_CLEARING" | "FIXED_ASSET_IMPAIRMENT_LOSS" | "OPENING_BALANCE_EQUITY" | "CATEGORY";

export interface FixedAssetReadiness {
  readonly items: readonly { readonly key: ReadinessKey; readonly done: boolean }[];
  readonly ready: boolean;
  readonly canRegister: boolean;
  readonly canRegisterOpening: boolean;
  readonly canDispose: boolean;
  readonly canSell: boolean;
}

interface ChartRow {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  type: string;
  normalBalance: string;
  isPostable: boolean;
  isActive: boolean;
  parentId: string | null;
}

const chartSelect = { id: true, code: true, name: true, nameAr: true, type: true, normalBalance: true, isPostable: true, isActive: true, parentId: true } as const;

const sideOf = (spec: AccountSpec): string => (spec.isContra ? (normalBalanceFor(spec.type) === "DEBIT" ? "CREDIT" : "DEBIT") : normalBalanceFor(spec.type));
const fits = (row: ChartRow, spec: AccountSpec): boolean => row.isPostable && row.isActive && row.type === spec.type && row.normalBalance === sideOf(spec);

// The folder a new account goes under: the template's folder, or the nearest ancestor of it that exists and can hold children.
function folderFor(chart: readonly ChartRow[], spec: AccountSpec): ChartRow | null {
  for (let length = spec.parentCode.length; length > 0; length--) {
    const row = chart.find((a) => a.code === spec.parentCode.slice(0, length));
    if (row && !row.isPostable && row.isActive) return row;
  }
  return null;
}

// An account that already does the job (the template's code, or the same name), otherwise the code a new one would get.
function resolveAccount(chart: readonly ChartRow[], spec: AccountSpec): { readonly existing: ChartRow } | { readonly existing: null; readonly code: string; readonly parentId: string | null } {
  const byCode = chart.find((a) => a.code === spec.code);
  if (byCode && fits(byCode, spec)) return { existing: byCode };
  const name = spec.name.toLowerCase();
  const byName = chart.find((a) => fits(a, spec) && a.name.trim().toLowerCase() === name);
  if (byName) return { existing: byName };
  const folder = folderFor(chart, spec);
  let code = byCode ? null : spec.code;
  if (code === null && folder) code = suggestNextChildCode(chart, folder.id);
  if (code === null) {
    const taken = new Set(chart.map((a) => a.code));
    let n = 1;
    while (taken.has(`${spec.code}${n}`)) n++;
    code = `${spec.code}${n}`;
  }
  return { existing: null, code, parentId: folder?.id ?? null };
}

export class FixedAssetSetupService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
    private readonly chartOfAccounts: ChartOfAccountsService,
    private readonly categories: AssetCategoryService,
    private readonly mappings: AccountMappingService,
  ) {}

  async preview(companyId: string): Promise<SetupPlan> {
    const [chart, categories, mapped] = await Promise.all([
      this.prisma.account.findMany({ where: { companyId }, select: chartSelect }),
      this.prisma.fixedAssetCategory.findMany({ where: { companyId }, select: { code: true, numberPrefix: true } }),
      this.prisma.accountMapping.findMany({ where: { companyId }, select: { key: true, accountId: true } }),
    ]);
    const plan = (spec: AccountSpec): SetupAccountPlan => {
      const found = resolveAccount(chart, spec);
      return found.existing
        ? { action: "REUSE", code: found.existing.code, name: found.existing.name, nameAr: found.existing.nameAr }
        : { action: "CREATE", code: found.code, name: spec.name, nameAr: spec.nameAr };
    };
    return {
      classes: FIXED_ASSET_CLASSES.map((c) => {
        const categoryExists = categories.some((x) => x.code === c.key || x.numberPrefix === c.prefix);
        const specs: readonly (readonly [SetupAccountRole, AccountSpec | null])[] = [["COST", c.cost], ["ACCUMULATED", c.accumulated], ["EXPENSE", c.expense]];
        return {
          key: c.key,
          name: c.name,
          nameAr: c.nameAr,
          numberPrefix: c.prefix,
          isDepreciable: c.isDepreciable,
          usefulLifeMonths: c.usefulLifeMonths,
          categoryExists,
          accounts: categoryExists ? [] : specs.flatMap(([role, spec]) => (spec ? [{ role, ...plan(spec) }] : [])),
        };
      }),
      mappings: MAPPING_SPECS.map(({ key, account }) => {
        const current = mapped.find((m) => m.key === key);
        const row = current ? chart.find((a) => a.id === current.accountId) : undefined;
        return row
          ? { key, alreadyMapped: true, action: "REUSE" as const, code: row.code, name: row.name, nameAr: row.nameAr }
          : { key, alreadyMapped: false, ...plan(account) };
      }),
    };
  }

  // Creates, in one transaction, only what is missing: accounts, the chosen categories and the unmapped keys. Running it
  // again changes nothing.
  async apply(selection: readonly SetupSelection[], actor: FixedAssetActor, correlationId: string): Promise<{ readonly accounts: number; readonly categories: number; readonly mappings: number }> {
    for (const item of selection) {
      if (!FIXED_ASSET_CLASSES.some((c) => c.key === item.key)) throw new FixedAssetError("CATEGORY_NOT_FOUND", `Unknown asset class ${item.key}`);
    }
    const events: { readonly action: string; readonly entityType: string; readonly entityId: string; readonly after: Record<string, unknown> }[] = [];
    const counts = { accounts: 0, categories: 0, mappings: 0 };
    await this.prisma.$transaction(
      async (tx) => {
        // Two people pressing "apply" together must not both create the same accounts.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fixed-asset-setup:${actor.companyId}`}))`;
        const chart = await tx.account.findMany({ where: { companyId: actor.companyId }, select: chartSelect });
        const ensure = async (spec: AccountSpec): Promise<string> => {
          const found = resolveAccount(chart, spec);
          if (found.existing) return found.existing.id;
          const created = await this.chartOfAccounts.createInTx(
            tx,
            { code: found.code, name: spec.name, nameAr: spec.nameAr, type: spec.type, isPostable: true, isContra: spec.isContra, ...(found.parentId ? { parentId: found.parentId } : {}) },
            actor,
          );
          chart.push(created);
          counts.accounts++;
          events.push({ action: "account.created", entityType: "Account", entityId: created.id, after: { ...created } });
          return created.id;
        };

        const categories = await tx.fixedAssetCategory.findMany({ where: { companyId: actor.companyId }, select: { code: true, numberPrefix: true } });
        for (const spec of FIXED_ASSET_CLASSES) {
          const chosen = selection.find((s) => s.key === spec.key);
          if (!chosen || categories.some((x) => x.code === spec.key || x.numberPrefix === spec.prefix)) continue;
          const assetAccountId = await ensure(spec.cost);
          const accumulatedId = spec.accumulated ? await ensure(spec.accumulated) : null;
          const expenseId = spec.expense ? await ensure(spec.expense) : null;
          const life = spec.isDepreciable ? (chosen.usefulLifeMonths ?? spec.usefulLifeMonths) : null;
          const id = await this.categories.createInTx(
            tx,
            { code: spec.key, name: spec.name, nameAr: spec.nameAr, numberPrefix: spec.prefix, isDepreciable: spec.isDepreciable, defaultUsefulLifeMonths: life, assetAccountId, accumulatedDepreciationAccountId: accumulatedId, depreciationExpenseAccountId: expenseId },
            actor,
          );
          counts.categories++;
          events.push({ action: "fixed_asset_category.created", entityType: "FixedAssetCategory", entityId: id, after: { code: spec.key, usefulLifeMonths: life } });
        }

        for (const { key, account } of MAPPING_SPECS) {
          const current = await tx.accountMapping.findUnique({ where: { companyId_key: { companyId: actor.companyId, key } } });
          if (current) continue;
          const accountId = await ensure(account);
          await this.mappings.createInTx(tx, key, accountId, actor);
          counts.mappings++;
          events.push({ action: "account_mapping.set", entityType: "AccountMapping", entityId: `${actor.companyId}:${key}`, after: { accountId } });
        }
      },
      { timeout: 60_000 },
    );
    for (const event of events) await this.audit.log({ actorId: actor.id, correlationId, ...event });
    return counts;
  }

  async readiness(companyId: string): Promise<FixedAssetReadiness> {
    const postable = { companyId, isPostable: true, isActive: true };
    const [costAccounts, contraAccounts, expenseAccounts, mapped, categories, depreciableCategories] = await Promise.all([
      this.prisma.account.count({ where: { ...postable, type: "ASSET", normalBalance: "DEBIT" } }),
      this.prisma.account.count({ where: { ...postable, type: "ASSET", normalBalance: "CREDIT" } }),
      this.prisma.account.count({ where: { ...postable, type: "EXPENSE", normalBalance: "DEBIT" } }),
      this.prisma.accountMapping.findMany({ where: { companyId, account: { isActive: true, isPostable: true }, key: { in: MAPPING_SPECS.map((m) => m.key) } }, select: { key: true } }),
      this.prisma.fixedAssetCategory.count({ where: { companyId, isActive: true } }),
      this.prisma.fixedAssetCategory.count({ where: { companyId, isActive: true, isDepreciable: true } }),
    ]);
    const has = new Set<string>(mapped.map((m) => m.key));
    const items: FixedAssetReadiness["items"] = [
      { key: "COST_ACCOUNTS", done: costAccounts > 0 },
      { key: "CONTRA_ACCOUNTS", done: contraAccounts > 0 },
      { key: "EXPENSE_ACCOUNTS", done: expenseAccounts > 0 },
      { key: "CATEGORY", done: categories > 0 && depreciableCategories > 0 },
      { key: "FIXED_ASSET_DISPOSAL_LOSS", done: has.has("FIXED_ASSET_DISPOSAL_LOSS") },
      { key: "FIXED_ASSET_DISPOSAL_GAIN", done: has.has("FIXED_ASSET_DISPOSAL_GAIN") },
      { key: "FIXED_ASSET_SALE_CLEARING", done: has.has("FIXED_ASSET_SALE_CLEARING") },
      { key: "FIXED_ASSET_IMPAIRMENT_LOSS", done: has.has("FIXED_ASSET_IMPAIRMENT_LOSS") },
      { key: "OPENING_BALANCE_EQUITY", done: has.has("OPENING_BALANCE_EQUITY") },
    ];
    return {
      items,
      ready: items.every((i) => i.done),
      canRegister: categories > 0,
      canRegisterOpening: categories > 0 && has.has("OPENING_BALANCE_EQUITY"),
      canSell: ["FIXED_ASSET_DISPOSAL_LOSS", "FIXED_ASSET_DISPOSAL_GAIN", "FIXED_ASSET_SALE_CLEARING"].every((key) => has.has(key)),
      canDispose: has.has("FIXED_ASSET_DISPOSAL_LOSS"),
    };
  }
}
