import type { PrismaClient } from "@erp/db";
import type { AccountMappingKey } from "../inventory/account-mapping.service.js";

// What each module needs configured before its first posting works. A key listed here is one the module's posting code
// resolves at runtime; add it here when a service starts resolving a new one.
export const MODULE_MAPPINGS = {
  SALES: ["ACCOUNTS_RECEIVABLE", "SALES_REVENUE", "VAT_OUTPUT", "COST_OF_GOODS_SOLD", "INVENTORY"],
  PURCHASES: ["ACCOUNTS_PAYABLE", "VAT_INPUT", "GRNI", "PURCHASE_PRICE_VARIANCE", "INVENTORY"],
  INVENTORY: ["INVENTORY", "GRNI", "PROJECT_ISSUE_EXPENSE", "COUNT_GAIN", "COUNT_LOSS", "COST_OF_GOODS_SOLD"],
  PAYMENTS: ["CASH_ACCOUNTS_PARENT", "BANK_ACCOUNTS_PARENT", "BANK_FEES_EXPENSE"],
  FIXED_ASSETS: [
    "FIXED_ASSET_DISPOSAL_LOSS",
    "FIXED_ASSET_DISPOSAL_GAIN",
    "FIXED_ASSET_IMPAIRMENT_LOSS",
    "FIXED_ASSET_SALE_CLEARING",
    "OPENING_BALANCE_EQUITY",
  ],
  PAYROLL: ["SALARY_EXPENSE", "GOSI_EMPLOYER_EXPENSE", "GOSI_PAYABLE", "NET_PAY_PAYABLE", "SALARY_ADVANCES_RECEIVABLE", "EOSB_EXPENSE", "EOSB_PAYABLE"],
} as const satisfies Record<string, readonly AccountMappingKey[]>;

export type ModuleKey = keyof typeof MODULE_MAPPINGS | "POS";
export type ReadinessRequirement = "TAX_CODES" | "WAREHOUSE" | "ASSET_CATEGORY";

const MODULE_REQUIREMENTS: Readonly<Record<keyof typeof MODULE_MAPPINGS, readonly ReadinessRequirement[]>> = {
  SALES: ["TAX_CODES", "WAREHOUSE"],
  PURCHASES: ["TAX_CODES", "WAREHOUSE"],
  INVENTORY: ["WAREHOUSE"],
  PAYMENTS: [],
  FIXED_ASSETS: ["ASSET_CATEGORY"],
  PAYROLL: [],
};

export interface ModuleReadiness {
  readonly module: ModuleKey;
  readonly ready: boolean;
  readonly missingMappings: readonly AccountMappingKey[];
  readonly missingRequirements: readonly ReadinessRequirement[];
}

export interface Readiness {
  readonly modules: readonly ModuleReadiness[];
  readonly ready: boolean;
}

export async function moduleReadiness(prisma: PrismaClient, companyId: string): Promise<Readiness> {
  const [mapped, taxCodes, warehouses, categories, registers] = await Promise.all([
    prisma.accountMapping.findMany({ where: { companyId }, select: { key: true } }),
    prisma.taxCode.count({ where: { companyId, isActive: true } }),
    prisma.warehouse.count({ where: { companyId, isActive: true } }),
    prisma.fixedAssetCategory.count({ where: { companyId, isActive: true } }),
    prisma.posRegister.findMany({ where: { companyId, isActive: true }, select: { cardAccountId: true } }),
  ]);
  const keys = new Set(mapped.map((m) => m.key));
  const met: Readonly<Record<ReadinessRequirement, boolean>> = { TAX_CODES: taxCodes > 0, WAREHOUSE: warehouses > 0, ASSET_CATEGORY: categories > 0 };

  const modules = (Object.keys(MODULE_MAPPINGS) as (keyof typeof MODULE_MAPPINGS)[]).map((module): ModuleReadiness => {
    const missingMappings = MODULE_MAPPINGS[module].filter((k) => !keys.has(k));
    const missingRequirements = MODULE_REQUIREMENTS[module].filter((r) => !met[r]);
    return { module, ready: missingMappings.length === 0 && missingRequirements.length === 0, missingMappings, missingRequirements };
  });
  // A cash difference is known only at close. Flag the missing mapping before the first such shift, without
  // requiring companies that have no tills to set one up. An accountant chooses the account explicitly.
  if (registers.length > 0) {
    const required: AccountMappingKey[] = [...MODULE_MAPPINGS.SALES, "CASH_ACCOUNTS_PARENT", "POS_CASH_OVER_SHORT"];
    if (registers.some((r) => r.cardAccountId !== null)) required.push("BANK_ACCOUNTS_PARENT");
    const missingMappings = required.filter((key) => !keys.has(key));
    const missingRequirements = MODULE_REQUIREMENTS.SALES.filter((requirement) => !met[requirement]);
    modules.push({ module: "POS", ready: missingMappings.length === 0 && missingRequirements.length === 0, missingMappings, missingRequirements });
  }
  return { modules, ready: modules.every((m) => m.ready) };
}
