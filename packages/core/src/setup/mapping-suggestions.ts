import type { PrismaClient } from "@erp/db";
import { suggestNextChildCode } from "../accounting/account-code.js";
import { ChartOfAccountsService, normalBalanceFor, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { ACCOUNT_MAPPING_KEYS, AccountMappingService, GROUP_MAPPING_KEYS, type AccountMappingKey } from "../inventory/account-mapping.service.js";

// Suggested account mappings for a company that uses the standard chart this product seeds. REVIEW: every row below is MY reading of
// the seeded chart's names, not an accounting ruling; each is only a proposal shown to the user, who confirms it, and a company's
// accountant should check them before the first real posting. Nothing is applied without that confirmation.
//
// The seeded chart is mostly folders (group accounts) with no postable account inside, so most suggestions say "create this account
// under that folder, then map it". The POS variance account needs an explicit choice by the company's accountant.

interface Rule {
  // MAP_EXISTING: map the postable account with this code. MAP_FOLDER: map this folder (the three per-employee keys).
  // CREATE_UNDER: create a postable account named so under the folder with this code, then map it.
  readonly action: "MAP_EXISTING" | "MAP_FOLDER" | "CREATE_UNDER";
  readonly code: string;
  readonly name?: string;
  readonly nameAr?: string;
  readonly expectedType?: AccountType;
}

const RULES: Readonly<Partial<Record<AccountMappingKey, Rule>>> = {
  CASH_ACCOUNTS_PARENT: { action: "MAP_FOLDER", code: "11101" },
  BANK_ACCOUNTS_PARENT: { action: "MAP_FOLDER", code: "11102" },
  INVENTORY: { action: "CREATE_UNDER", code: "1110801", name: "Inventory", nameAr: "مخزون البضاعة" },
  GRNI: { action: "MAP_EXISTING", code: "2110602" },
  ACCOUNTS_PAYABLE: { action: "CREATE_UNDER", code: "2110601", name: "Accounts payable", nameAr: "الموردون" },
  VAT_INPUT: { action: "MAP_EXISTING", code: "1111701" },
  ACCOUNTS_RECEIVABLE: { action: "CREATE_UNDER", code: "1110901", name: "Accounts receivable", nameAr: "العملاء" },
  SALES_REVENUE: { action: "MAP_EXISTING", code: "4110301" },
  VAT_OUTPUT: { action: "CREATE_UNDER", code: "2111010", name: "VAT output", nameAr: "ضريبة القيمة المضافة - مخرجات" },
  SALARY_EXPENSE: { action: "CREATE_UNDER", code: "6110101", name: "Salaries expense", nameAr: "مصروف الرواتب" },
  NET_PAY_PAYABLE: { action: "CREATE_UNDER", code: "2111101", name: "Net salaries payable", nameAr: "صافي الرواتب المستحقة" },
  GOSI_PAYABLE: { action: "CREATE_UNDER", code: "2110901", name: "Social insurance payable", nameAr: "التأمينات الاجتماعية المستحقة" },
  SALARY_ADVANCES_RECEIVABLE: { action: "CREATE_UNDER", code: "1111201", name: "Employee advances", nameAr: "سلف الموظفين" },
  EOSB_PAYABLE: { action: "CREATE_UNDER", code: "2210201", name: "End-of-service payable", nameAr: "مكافأة نهاية الخدمة المستحقة" },
  EMPLOYEE_ADVANCES_PARENT: { action: "MAP_FOLDER", code: "1111201" },
  EMPLOYEE_SALARY_PAYABLE_PARENT: { action: "MAP_FOLDER", code: "2111101" },
  EMPLOYEE_EOSB_PARENT: { action: "MAP_FOLDER", code: "2111102" },
  CUSTOMER_LEDGER_PARENT: { action: "MAP_FOLDER", code: "1110901" },
  SUPPLIER_LEDGER_PARENT: { action: "MAP_FOLDER", code: "2110601" },
  // REVIEW: the choice of folder (and therefore of statement line) for each of the keys below needs an accountant.
  COUNT_GAIN: { action: "CREATE_UNDER", code: "49101", name: "Stock count gain", nameAr: "أرباح فروقات الجرد" },
  COUNT_LOSS: { action: "CREATE_UNDER", code: "49102", name: "Stock count loss", nameAr: "خسائر فروقات الجرد" },
  // Reuse the accounts supplied by the standard chart or the fixed-asset wizard. Leave missing accounts to
  // the wizard so older charts do not get a second set of accounts under unrelated folders.
  FIXED_ASSET_DISPOSAL_LOSS: { action: "MAP_EXISTING", code: "4910203", expectedType: "EXPENSE" },
  FIXED_ASSET_DISPOSAL_GAIN: { action: "MAP_EXISTING", code: "4910103", expectedType: "REVENUE" },
  FIXED_ASSET_IMPAIRMENT_LOSS: { action: "MAP_EXISTING", code: "4910204", expectedType: "EXPENSE" },
  FIXED_ASSET_SALE_CLEARING: { action: "MAP_EXISTING", code: "1112002", expectedType: "ASSET" },
  OPENING_BALANCE_EQUITY: { action: "MAP_EXISTING", code: "3510102", expectedType: "EQUITY" },
  COST_OF_GOODS_SOLD: { action: "CREATE_UNDER", code: "51102", name: "Cost of goods sold", nameAr: "تكلفة البضاعة المباعة" },
  PURCHASE_PRICE_VARIANCE: { action: "CREATE_UNDER", code: "51102", name: "Purchase price variance", nameAr: "فروقات أسعار الشراء" },
  PROJECT_ISSUE_EXPENSE: { action: "CREATE_UNDER", code: "5110101", name: "Materials issued to projects", nameAr: "مواد مصروفة للمشاريع" },
  BANK_FEES_EXPENSE: { action: "CREATE_UNDER", code: "6110702", name: "Bank fees", nameAr: "عمولات ورسوم بنكية" },
  GOSI_EMPLOYER_EXPENSE: { action: "CREATE_UNDER", code: "61101", name: "Social insurance expense", nameAr: "مصروف التأمينات الاجتماعية" },
  EOSB_EXPENSE: { action: "CREATE_UNDER", code: "61101", name: "End-of-service expense", nameAr: "مصروف مكافأة نهاية الخدمة" },
};

export interface MappingSuggestion {
  readonly key: AccountMappingKey;
  readonly action: Rule["action"];
  readonly folderCode: string;
  readonly folderName: string;
  readonly folderNameAr: string | null;
  // The account that will be mapped: an existing one, or the one that will be created (code and names).
  readonly accountCode: string;
  readonly accountName: string;
  readonly accountNameAr: string | null;
}

export interface ApplySuggestionResult {
  readonly key: AccountMappingKey;
  readonly status: "APPLIED" | "SKIPPED";
  readonly reason?: string;
}

export interface SuggestionActor {
  readonly id: string;
  readonly companyId: string;
}

export class MappingSuggestionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly mappings: AccountMappingService,
    private readonly chart: ChartOfAccountsService,
  ) {}

  // The proposals for the keys this company has not mapped yet and whose folder or account exists in its chart.
  async suggestions(companyId: string): Promise<readonly MappingSuggestion[]> {
    const mapped = new Set((await this.prisma.accountMapping.findMany({ where: { companyId }, select: { key: true } })).map((m) => m.key));
    const accounts = await this.prisma.account.findMany({ where: { companyId }, select: { id: true, code: true, name: true, nameAr: true, type: true, normalBalance: true, isPostable: true, isActive: true, parentId: true } });
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const out: MappingSuggestion[] = [];
    for (const key of ACCOUNT_MAPPING_KEYS) {
      const rule = RULES[key];
      if (!rule || mapped.has(key)) continue;
      const target = byCode.get(rule.code);
      if (!target || !target.isActive) continue;
      if (rule.expectedType && (target.type !== rule.expectedType || target.normalBalance !== normalBalanceFor(rule.expectedType))) continue;
      if (rule.action === "MAP_EXISTING" && !target.isPostable) continue;
      if (rule.action !== "MAP_EXISTING" && target.isPostable) continue;
      if (rule.action === "MAP_FOLDER" && GROUP_MAPPING_KEYS[key] !== target.type) continue;
      const existing = rule.action === "CREATE_UNDER" ? accounts.find((a) => a.parentId === target.id && a.name === rule.name && a.isPostable && a.isActive) : undefined;
      if (existing) {
        out.push({ key, action: "MAP_EXISTING", folderCode: target.code, folderName: target.name, folderNameAr: target.nameAr, accountCode: existing.code, accountName: existing.name, accountNameAr: existing.nameAr });
      } else if (rule.action === "CREATE_UNDER") {
        const code = suggestNextChildCode(accounts, target.id);
        if (code === null) continue;
        out.push({ key, action: rule.action, folderCode: target.code, folderName: target.name, folderNameAr: target.nameAr, accountCode: code, accountName: rule.name!, accountNameAr: rule.nameAr ?? null });
      } else {
        out.push({ key, action: rule.action, folderCode: target.code, folderName: target.name, folderNameAr: target.nameAr, accountCode: target.code, accountName: target.name, accountNameAr: target.nameAr });
      }
    }
    return out;
  }

  // Applies the chosen proposals one by one (each is its own transaction; one that no longer fits is skipped, the rest still apply).
  async apply(keys: readonly AccountMappingKey[], actor: SuggestionActor, correlationId: string): Promise<readonly ApplySuggestionResult[]> {
    const results: ApplySuggestionResult[] = [];
    for (const key of keys) {
      // Re-read each time: an earlier application may have created accounts whose codes the next one must not reuse.
      const current = (await this.suggestions(actor.companyId)).find((s) => s.key === key);
      if (!current) {
        results.push({ key, status: "SKIPPED", reason: "NO_LONGER_APPLICABLE" });
        continue;
      }
      try {
        let accountId: string;
        if (current.action === "CREATE_UNDER") {
          const folder = await this.prisma.account.findFirstOrThrow({ where: { companyId: actor.companyId, code: current.folderCode }, select: { id: true, type: true } });
          const created = await this.chart.create(
            { code: current.accountCode, name: current.accountName, ...(current.accountNameAr ? { nameAr: current.accountNameAr } : {}), type: folder.type as AccountType, isPostable: true, parentId: folder.id },
            actor,
            correlationId,
          );
          accountId = created.id;
        } else {
          accountId = (await this.prisma.account.findFirstOrThrow({ where: { companyId: actor.companyId, code: current.accountCode }, select: { id: true } })).id;
        }
        await this.mappings.set(key, accountId, actor, correlationId);
        results.push({ key, status: "APPLIED" });
      } catch (error) {
        results.push({ key, status: "SKIPPED", reason: error instanceof Error ? error.name : "UNEXPECTED" });
      }
    }
    return results;
  }
}
