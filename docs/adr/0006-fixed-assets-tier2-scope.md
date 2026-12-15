# ADR-0006: Fixed assets as a Tier 2 module (phases 3 and 4)

**Status:** Accepted — 2026-12-08 (Osama asked for the whole plan in `tasks/20-fixed-assets/` to be built)

## Context

`docs/00-PRODUCT-BRIEF.md` §6 puts fixed assets in Tier 2. The module already existed and was unusable (no contra
account could be created). Phase 1 fixes that. Phases 3 and 4 add new capability and need explicit scope approval.

## Decision

Build: sale with a tax invoice; declining-balance and units-of-production methods; capital additions and prospective
changes in estimate; impairment (and revaluation only if the accountant approves it); pause/resume; split and partial
disposal; assets from supplier invoice lines; tags and labels; transfers; physical verification; maintenance, warranty
and insurance records; Excel import; reports, forecast and a dashboard widget. A tax depreciation book is a spike only.

## Rules that bound the work

- Every ledger effect goes through `IAccountingEngine` in the caller's transaction; posted records are never edited.
- A sale is an ordinary sales invoice (`SalesInvoiceService`). The compliance pack handles ZATCA; this module holds no
  compliance code.
- Changes in estimate are prospective. Posted depreciation is never recomputed.
- Money is `Decimal`; the last period absorbs the rounding residue.
- Accounting judgements are marked `// REVIEW:` and listed in `tasks/20-fixed-assets/BLOCKERS.md` for the accountant.

## Consequences

A larger surface to support. The accounting treatments marked for review must be confirmed before a customer relies on
them.
