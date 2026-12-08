import type { PrismaClient } from "@erp/db";
import type { TransactionClient } from "../contracts.js";

// A control account is owned by a subledger: only that subledger's documents may post to it, otherwise the ledger and the
// subledger drift apart. `accounts.control_source` is derived from configuration, never typed by a user.
export type ControlSource = "AR" | "AP" | "INVENTORY" | "VAT" | "FIXED_ASSETS";

export class ControlAccountError extends Error {
  readonly code = "CONTROL_ACCOUNT_MANUAL_POSTING";
  constructor(
    readonly accountCode: string,
    readonly controlSource: string,
  ) {
    super(`Account ${accountCode} is controlled by the ${controlSource} subledger and does not accept manual entries`);
    this.name = "ControlAccountError";
  }
}

// Recomputes the flag for one company from its mappings, ledger groups and asset categories. Idempotent; call it in the same
// transaction as any change to one of those three. An account that stops being configured keeps the flag while it has
// postings, because its balance still belongs to the subledger that created it.
// Hook for the fixed-assets module: call this inside the transaction that creates or updates an asset category so its
// accounts are flagged FIXED_ASSETS at once (not wired yet; until then they are flagged at the next sync).
export async function syncControlAccounts(tx: TransactionClient, companyId: string): Promise<void> {
  await tx.$executeRaw`
    WITH RECURSIVE ledger_tree AS (
      SELECT a.id, CASE m.key WHEN 'CUSTOMER_LEDGER_PARENT' THEN 'AR' ELSE 'AP' END AS source
        FROM account_mappings m JOIN accounts a ON a.id = m.account_id AND a.company_id = m.company_id
        WHERE m.company_id = ${companyId} AND m.key IN ('CUSTOMER_LEDGER_PARENT', 'SUPPLIER_LEDGER_PARENT')
      UNION
      SELECT c.id, t.source FROM accounts c JOIN ledger_tree t ON c.parent_id = t.id WHERE c.company_id = ${companyId}
    ),
    wanted AS (
      SELECT DISTINCT ON (id) id, source FROM (
        SELECT m.account_id AS id, CASE m.key
            WHEN 'ACCOUNTS_RECEIVABLE' THEN 'AR' WHEN 'ACCOUNTS_PAYABLE' THEN 'AP'
            WHEN 'INVENTORY' THEN 'INVENTORY' ELSE 'VAT' END AS source, 1 AS rank
          FROM account_mappings m
          WHERE m.company_id = ${companyId}
            AND m.key IN ('ACCOUNTS_RECEIVABLE', 'ACCOUNTS_PAYABLE', 'INVENTORY', 'VAT_INPUT', 'VAT_OUTPUT')
        UNION ALL
        SELECT t.id, t.source, 2 FROM ledger_tree t
        UNION ALL
        SELECT unnest(ARRAY[c.asset_account_id, c.accumulated_depreciation_account_id]), 'FIXED_ASSETS', 3
          FROM fixed_asset_categories c WHERE c.company_id = ${companyId}
      ) x WHERE id IS NOT NULL ORDER BY id, rank, source
    )
    UPDATE accounts a SET control_source = w.source
      FROM accounts s LEFT JOIN wanted w ON w.id = s.id
      WHERE a.id = s.id AND a.company_id = ${companyId}
        AND a.control_source IS DISTINCT FROM w.source
        AND (w.source IS NULL OR a.is_postable)
        AND (w.source IS NOT NULL OR NOT EXISTS (SELECT 1 FROM journal_entry_lines l WHERE l.account_id = a.id))`;
}

export interface ManualControlEntry {
  readonly journalEntryId: string;
  readonly number: string;
  readonly entryDate: Date;
  readonly accountCode: string;
  readonly accountName: string;
  readonly accountNameAr: string | null;
  readonly controlSource: string;
  readonly debit: string;
  readonly credit: string;
  readonly currency: string;
  readonly overrideReason: string | null;
}

// The one-time review list: manual lines already sitting on control accounts. Read only — posted entries are never changed.
export async function listManualControlEntries(prisma: PrismaClient, companyId: string): Promise<ManualControlEntry[]> {
  const lines = await prisma.journalEntryLine.findMany({
    where: { journalEntry: { companyId, sourceModule: "manual" }, account: { companyId, controlSource: { not: null } } },
    select: {
      debit: true,
      credit: true,
      account: { select: { code: true, name: true, nameAr: true, controlSource: true } },
      journalEntry: { select: { id: true, number: true, entryDate: true, currency: true, controlOverrideReason: true } },
    },
    orderBy: [{ journalEntry: { entryDate: "desc" } }, { journalEntryId: "desc" }, { lineNumber: "asc" }],
    take: 1000,
  });
  return lines.map((l) => ({
    journalEntryId: l.journalEntry.id,
    number: l.journalEntry.number,
    entryDate: l.journalEntry.entryDate,
    accountCode: l.account.code,
    accountName: l.account.name,
    accountNameAr: l.account.nameAr,
    controlSource: l.account.controlSource ?? "",
    debit: l.debit.toFixed(2),
    credit: l.credit.toFixed(2),
    currency: l.journalEntry.currency,
    overrideReason: l.journalEntry.controlOverrideReason,
  }));
}
