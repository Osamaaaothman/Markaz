# Fixed assets module

Built at Osama's request outside official Tier 1 scope (`docs/01-OPEN-DECISIONS.md` C.5).
Plan and rulings: `docs/Planning/fixed-assets-plan.md`.

## What it does

| Capability | Service | Ledger effect |
|---|---|---|
| Categories (accounts, default life, residual %, number prefix) | `AssetCategoryService` | none |
| Draft asset, edit, delete | `FixedAssetService` | none |
| Capitalise a draft (net cost, from a non-control source) | `FixedAssetService.capitalize` | Dr asset / Cr source |
| Opening asset with prior depreciation | `FixedAssetService.registerOpening` | Dr asset / Cr accumulated / Cr opening equity |
| Asset bought on a supplier invoice (`kind: "ASSET"` line) | `registerAssetFromSupplierInvoice` (called by purchasing) | inside the invoice entry |
| Transfer (location, custodian, cost center) | `FixedAssetService.transfer` | none |
| Monthly depreciation run, preview, reverse latest | `DepreciationRunService` | Dr expense / Cr accumulated, one pair per asset |
| Disposal (scrap, loss, write-off) | `FixedAssetDisposalService` | final depreciation + Dr accumulated, Dr loss / Cr asset |
| Sale through the sales service | FixedAssetSaleService | Invoice credits clearing, disposal debits the same net amount and recognizes gain or loss |
| Addition, impairment, estimate, split and pause | FixedAssetChangeService | New entries for additions and impairment, prospective schedule changes |
| Register as of a date, movement, forecast, ledger reconciliation | `FixedAssetReportsService` | read-only |

## Rules that matter

- **Depreciation** (`depreciation.ts`, pure): straight line, declining balance or actual units. Every amount is the
  difference between two cumulative targets, each rounded half-up to the currency minor unit once, so
  the life always ends exactly at the residual value.
- **Runs go forward**: one posted run per month, never before the latest posted run, never for a month
  that has not started. Assets brought in late are caught up in the next run (`isCatchUp`).
- **Reversal** only for the latest run and only while none of its assets has moved since (disposal or later change).
  It posts a mirror entry on the run date, so the run's period must still be open.
- **Locking**: runs and disposals take a per-company advisory lock; asset rows are locked `FOR UPDATE`.
- **Immutability**: posted journal lines never change. The current position is rebuilt from dated events for historical reports. Asset categories with posted assets cannot change
  their accounts or prefix.

## Owned tables

`fixed_asset_categories`, `fixed_assets`, `depreciation_runs`, `depreciation_run_lines` (insert-only),
`fixed_asset_disposals` (only the reversal link and timestamp may be updated), `fixed_asset_transfers` (insert-only). Adds
`supplier_invoice_lines.fixed_asset_category_id`.

## Dependencies

Core contracts only (`IAccountingEngine`, `INumberingService` via the series table, `IAuditLogger`),
AccountMappingService resolves the opening, impairment, clearing, gain and loss mappings.
SalesInvoiceService owns invoice validation, tax calculation, numbering and compliance dispatch.
The rejected-invoice void path restores the previous asset status, accumulated amount and posting horizon
inside the same transaction. Credit notes on live asset sales are blocked.

## Activation and checks

Apply the four 20261208 asset migrations followed by 20261215140000_fixed_asset_posting_guards.
Regenerate the Prisma client. The final migration restricts the runtime role's disposal update rights
and adds invoice and reversal references. Review existing mappings and run the setup preview as
an account, mapping and asset category administrator. Reapplying skips configured mappings.
Check the register against the ledger before enabling monthly runs. The worker runs only opted-in
companies. Keep notification email empty during testing. The forecast excludes paused and units-based
assets and past-due catch-up. A printed QR uses the current origin and asset route, with normal sign-in.

On the accounting hardening schema, category create and update call syncControlAccounts in the same
transaction, including setup. Build that schema together with its helper. On the earlier schema the
control column does not exist and the separate manual journal restrictions do not apply.

## Known gaps

- One asset per supplier invoice line. Split multi-unit assets before partial disposal.
- Revaluation, reversing impairment and tax depreciation await accounting decisions.
- Cost centre transfers change subsequent allocations. They do not post retrospective reclassifications.
- Physical counts, maintenance and insurance reminders, bulk opening import and a home dashboard widget
  remain outside these screens. Reports and the detailed schedule are available from Fixed assets.
- Single company currency only. See tasks/20-fixed-assets/BLOCKERS.md for review points.
