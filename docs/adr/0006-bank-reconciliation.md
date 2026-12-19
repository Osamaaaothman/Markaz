# ADR-0006: Bank statement import and reconciliation

## Status
Accepted — 2026-12-08

## Context
Accountants reconcile each bank account monthly. Posted journal lines are immutable
(CLAUDE.md §1), so "reconciled" cannot be a column on `journal_entry_lines`. No real
Saudi bank export samples are available yet.

## Decision
- A reconciliation is a set of rows in `bank_matches`, each linking one posted journal
  line on the bank account to one imported statement line. Matching never touches the
  ledger. Unmatching deletes the match row and is audited.
- A match with no statement line marks a ledger line as cleared before statement imports
  began (opening balances), so it does not stay outstanding forever.
- One statement line may match several ledger lines (a deposit covering several
  receipts); the signed sums must be equal. A ledger line is matched at most once
  (unique constraint).
- Re-import is prevented per line, not per file: a hash of date, amount, reference,
  description and the occurrence number of identical rows is unique per bank account.
- CSV/XLSX are parsed in the browser (existing import worker) and columns are mapped by
  the user; the mapping is saved per bank account. OFX, MT940 and CAMT.053 are parsed on
  the server from their published formats.
- Entries created from unmatched lines post through `IAccountingEngine`. Receivable,
  payable and party accounts are refused: those need a receipt or payment voucher so the
  party sub-ledger stays right.
- Only the company's base currency is supported.

## Alternatives considered
- A `reconciled` flag on journal lines: rejected, requires UPDATE on an immutable table.
- File-hash deduplication only: rejected, overlapping date ranges would duplicate lines.

## Consequences
- Reconciliation history is derived from match rows; there is no frozen "closed
  reconciliation" document yet (known gap).
- Foreign-currency bank accounts need a later extension.
