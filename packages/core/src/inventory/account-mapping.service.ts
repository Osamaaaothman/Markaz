import type { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { lockControlConfiguration, overlapsAssetMapping, syncControlAccounts } from "../accounting/control-accounts.js";
import type { IAuditLogger, TransactionClient } from "../contracts.js";

// What each amount in an M4 posting means — never an account code or name, that is tenant
// configuration resolved through this table (docs/05-ACCOUNTING-INTEGRITY-RULES.md §4:
// "Account mapping is configuration. Modules say 'inventory increased'; a per-tenant mapping
// resolves that to an account.").
export const ACCOUNT_MAPPING_KEYS = [
  "INVENTORY",
  "GRNI",
  "PROJECT_ISSUE_EXPENSE",
  "COUNT_LOSS",
  "COUNT_GAIN",
  // M5 purchasing: where a supplier invoice posts its payable, input VAT and price variance.
  "ACCOUNTS_PAYABLE",
  "VAT_INPUT",
  "PURCHASE_PRICE_VARIANCE",
  // Charges the bank takes on a transfer; their VAT goes to VAT_INPUT.
  "BANK_FEES_EXPENSE",
  // M6 sales: receivable, revenue, output VAT and cost of goods sold.
  "ACCOUNTS_RECEIVABLE",
  "SALES_REVENUE",
  "VAT_OUTPUT",
  "COST_OF_GOODS_SOLD",
  // M-HR1 payroll: gross salary expense, the employer's GOSI share (also an expense), the
  // combined GOSI liability until remitted, net pay owed to employees, the receivable for
  // advances outstanding, and the end-of-service accrual.
  "SALARY_EXPENSE",
  "GOSI_EMPLOYER_EXPENSE",
  "GOSI_PAYABLE",
  "NET_PAY_PAYABLE",
  "SALARY_ADVANCES_RECEIVABLE",
  "EOSB_EXPENSE",
  "EOSB_PAYABLE",
  // Per-employee accounts: the three GROUP accounts (not postable) under which each new employee gets their own advance,
  // salary-payable and end-of-service-payable accounts. Unlike every other key these map a group, not a leaf.
  "EMPLOYEE_ADVANCES_PARENT",
  "EMPLOYEE_SALARY_PAYABLE_PARENT",
  "EMPLOYEE_EOSB_PARENT",
  // Per-party accounts: GROUP accounts under which a postable leaf is auto-created for each new customer/supplier.
  "CUSTOMER_LEDGER_PARENT",
  "SUPPLIER_LEDGER_PARENT",
  "CASH_ACCOUNTS_PARENT",
  "BANK_ACCOUNTS_PARENT",
  // Fixed assets: the loss when an asset leaves the register before it is fully written down, and the equity account that
  // takes the book value of an asset brought in with its opening balance. Optional: only needed once those happen.
  "FIXED_ASSET_DISPOSAL_LOSS",
  // The gain when an asset is sold for more than its book value.
  "FIXED_ASSET_DISPOSAL_GAIN", "FIXED_ASSET_IMPAIRMENT_LOSS", "FIXED_ASSET_SALE_CLEARING",
  "OPENING_BALANCE_EQUITY",
  // Point of sale: the difference between counted and expected cash when a till session closes. REVIEW: accountant.
  "POS_CASH_OVER_SHORT",
] as const;
export type AccountMappingKey = (typeof ACCOUNT_MAPPING_KEYS)[number];

// Keys that map a group account (its children are created per employee) instead of a postable leaf, with the account
// type the group must have.
export const GROUP_MAPPING_KEYS: Readonly<Partial<Record<AccountMappingKey, "ASSET" | "LIABILITY">>> = {
  EMPLOYEE_ADVANCES_PARENT: "ASSET",
  EMPLOYEE_SALARY_PAYABLE_PARENT: "LIABILITY",
  EMPLOYEE_EOSB_PARENT: "LIABILITY",
  CUSTOMER_LEDGER_PARENT: "ASSET",
  SUPPLIER_LEDGER_PARENT: "LIABILITY",
  CASH_ACCOUNTS_PARENT: "ASSET",
  BANK_ACCOUNTS_PARENT: "ASSET",
};

export interface AccountMappingEntry {
  readonly key: AccountMappingKey;
  // null when this tenant has not configured this key yet.
  readonly accountId: string | null;
  readonly accountCode: string | null;
  readonly accountName: string | null;
}

export interface AccountMappingActor {
  readonly id: string;
  readonly companyId: string;
}

export class AccountMappingError extends Error {
  constructor(
    readonly code: "ACCOUNT_NOT_FOUND" | "ACCOUNT_NOT_POSTABLE" | "ACCOUNT_NOT_GROUP" | "ACCOUNT_WRONG_TYPE",
    message: string,
  ) {
    super(message);
    this.name = "AccountMappingError";
  }
}

// An unmapped key the caller actually needed to post — distinct from AccountMappingError so a
// posting service can turn it into one clear, translated error instead of a generic failure.
export class UnmappedAccountError extends Error {
  constructor(readonly key: AccountMappingKey) {
    super(`No account is mapped to "${key}" for this company yet`);
    this.name = "UnmappedAccountError";
  }
}

export class AccountMappingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  // Every key, configured or not — the settings screen needs to show gaps, not just what is
  // already set.
  async list(companyId: string): Promise<AccountMappingEntry[]> {
    const rows = await this.prisma.accountMapping.findMany({
      where: { companyId },
      select: { key: true, account: { select: { id: true, code: true, name: true } } },
    });
    const byKey = new Map(rows.map((r) => [r.key, r.account]));

    return ACCOUNT_MAPPING_KEYS.map((key) => {
      const account = byKey.get(key);
      return {
        key,
        accountId: account?.id ?? null,
        accountCode: account?.code ?? null,
        accountName: account?.name ?? null,
      };
    });
  }

  async set(key: AccountMappingKey, accountId: string, actor: AccountMappingActor, correlationId: string): Promise<AccountMappingEntry> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, companyId: actor.companyId },
      select: { id: true, code: true, name: true, isPostable: true, type: true },
    });
    if (!account) throw new AccountMappingError("ACCOUNT_NOT_FOUND", "Account not found");
    const groupType = GROUP_MAPPING_KEYS[key];
    if (groupType !== undefined) {
      // A per-employee parent: a group the employee accounts are created under, so it must not take postings itself.
      if (account.isPostable) throw new AccountMappingError("ACCOUNT_NOT_GROUP", "Choose a group account, not a postable one");
      if (account.type !== groupType) throw new AccountMappingError("ACCOUNT_WRONG_TYPE", `This key needs a ${groupType.toLowerCase()} group account`);
    } else if (!account.isPostable) {
      // A mapped account is where real postings land, so it must be a leaf, postable account —
      // the same rule account creation itself enforces for a parent (docs/05 §4).
      throw new AccountMappingError("ACCOUNT_NOT_POSTABLE", "Only a postable (leaf) account can be mapped");
    }

    const before = await this.prisma.$transaction(async (tx) => {
      await lockControlConfiguration(tx, actor.companyId);
      const previous = await tx.accountMapping.findUnique({
        where: { companyId_key: { companyId: actor.companyId, key } },
      });
      await tx.accountMapping.upsert({
        where: { companyId_key: { companyId: actor.companyId, key } },
        create: { id: newId(), companyId: actor.companyId, key, accountId, updatedBy: actor.id },
        update: { accountId, updatedBy: actor.id },
      });
      await this.syncMapping(tx, actor.companyId, key, accountId);
      return previous;
    });

    await this.audit.log({
      actorId: actor.id,
      action: "account_mapping.set",
      entityType: "AccountMapping",
      entityId: `${actor.companyId}:${key}`,
      ...(before ? { before: { accountId: before.accountId } } : {}),
      after: { accountId },
      correlationId,
    });

    return { key, accountId: account.id, accountCode: account.code, accountName: account.name };
  }

  // Maps a key that is not mapped yet, inside a caller's transaction (the fixed-assets setup step, which has just
  // created or checked the postable account). The caller writes the audit record.
  async createInTx(tx: TransactionClient, key: AccountMappingKey, accountId: string, actor: AccountMappingActor): Promise<void> {
    await lockControlConfiguration(tx, actor.companyId);
    const account = await tx.account.findFirst({ where: { id: accountId, companyId: actor.companyId, isPostable: true }, select: { id: true } });
    if (!account) throw new AccountMappingError("ACCOUNT_NOT_FOUND", "Account not found");
    await tx.accountMapping.create({ data: { id: newId(), companyId: actor.companyId, key, accountId, updatedBy: actor.id } });
    await this.syncMapping(tx, actor.companyId, key, accountId);
  }

  private async syncMapping(tx: TransactionClient, companyId: string, key: AccountMappingKey, accountId: string): Promise<void> {
    // Check before the sync can replace a fixed-asset control flag with the mapping's higher-priority flag.
    if (await overlapsAssetMapping(tx, companyId, { mappingKey: key })) {
      throw new AccountMappingError("ACCOUNT_WRONG_TYPE", "This account or one of its children is controlled by fixed assets");
    }
    if (key.startsWith("FIXED_ASSET_") || key === "OPENING_BALANCE_EQUITY" || key === "POS_CASH_OVER_SHORT") {
      const controlled = await tx.account.findFirst({ where: { id: accountId, companyId, controlSource: { not: null } }, select: { id: true } });
      if (controlled) throw new AccountMappingError("ACCOUNT_WRONG_TYPE", "Choose an account that is not controlled by a subledger");
    }
    await syncControlAccounts(tx, companyId);
  }

  // Resolves a key to its mapped account id inside the caller's own transaction — used by the
  // posting services (goods receipt, stock issue, stock count) so the "is this key mapped"
  // check and the posting itself are part of the same all-or-nothing unit of work
  // (docs/02-ARCHITECTURE-RULES.md §5).
  async resolve(tx: TransactionClient, companyId: string, key: AccountMappingKey): Promise<string> {
    const mapping = await tx.accountMapping.findUnique({
      where: { companyId_key: { companyId, key } },
      select: { accountId: true },
    });
    if (!mapping) throw new UnmappedAccountError(key);
    return mapping.accountId;
  }
}
