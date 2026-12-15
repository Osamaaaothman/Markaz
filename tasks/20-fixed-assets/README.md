# 20 — Fixed assets: root-cause fix and full rebuild plan

Module: `packages/core/src/fixed-assets/**`, `apps/api/src/fixed-assets/**`, `apps/web/src/features/fixed-assets/**`
Scope note: fixed assets is a **Tier 2** feature per `docs/00-PRODUCT-BRIEF.md` §6. It already exists in the code, so
fixing it is in scope; the new capabilities in Phase 3+ need Osama's explicit approval (ADR) before they are built.

---

## 1. Why "it does not work" — diagnosis with evidence

### Root cause (blocking): a depreciable category can never be created

1. A depreciable asset category requires an **accumulated depreciation** account that is an `ASSET` account with
   `normalBalance = CREDIT` (a contra-asset):
   - API side: `packages/core/src/fixed-assets/asset-category.service.ts` → `validateAccounts` (≈ lines 195–216).
   - UI side: `apps/web/src/features/fixed-assets/AssetCategoriesPage.tsx` filters the dropdown with
     `type === "ASSET" && normalBalance === "CREDIT"`.
2. There is **no way to create such an account**:
   - `packages/core/src/accounting/chart-of-accounts.service.ts` (≈ line 182) sets
     `normalBalance: normalBalanceFor(input.type)` — always DEBIT for ASSET.
   - The create/update DTO rejects `normalBalance` on purpose (`apps/api/src/accounting/dto/account-dtos.spec.ts`
     ≈ line 25).
   - The CoA template has `12102` (accumulated depreciation) as a CREDIT **folder** with **no postable children**
     (`packages/db/prisma/coa-template.json`). A child created under it through the UI gets DEBIT (rule 1 above).
   - The accounts dropdown endpoint returns postable + active accounts only
     (`apps/api/src/accounting/accounting.controller.ts`, GET accounts) — the CREDIT folder never appears.
3. Result: the dropdown is always empty → no depreciable category → no depreciable asset → no depreciation run → the
   whole module looks broken.

### Contributing defects

| # | Defect | Evidence | Effect |
|---|---|---|---|
| C1 | Depreciation expense parent `61109` is a non-postable folder with no children | `coa-template.json` | The expense dropdown is empty for a fresh tenant too |
| C2 | Tests and QA use accounts created directly with Prisma (CREDIT set by hand) | `scripts/check-fixed-assets.mjs` fixture; core specs | Tests pass while the real path is impossible |
| C3 | `OPENING_BALANCE_EQUITY` mapping is optional and not proposed | `fixed-asset.service.ts` ≈ line 506; `setup-status.service.ts` `OPTIONAL_KEYS` | Registering an existing asset with prior depreciation fails at the last step with `MAPPING_MISSING` |
| C4 | `FIXED_ASSET_DISPOSAL_LOSS` (and gain) optional and not proposed | `disposal.service.ts` ≈ line 186 | Disposal fails at the last step |
| C5 | Depreciation runs are manual only | no scheduled job | Users forget months; books are wrong at period close |
| C6 | Nothing tells the user what is missing | no readiness check on the module | Users meet errors one at a time |
| C7 | Asset accounts (cost, accumulated depreciation) are open to manual journal entries | no control-account flag | Subledger and GL drift apart silently |

### Missing capabilities (compared with Daftra, Qoyod, Odoo, ERPNext)

Public product pages and docs of these systems describe (verify specifics before copying any behaviour):
- **Daftra / Qoyod** (Saudi market): asset register with categories, straight-line depreciation with automatic monthly
  entries, sale of an asset (with an invoice), disposal/write-off, asset reports; Qoyod links asset purchase to the
  supplier invoice.
- **Odoo**: asset models (category templates) auto-create assets from vendor bills, linear / degressive /
  degressive-then-linear, prorata (daily / constant periods), modify asset (re-evaluate value, change life), pause,
  sell or dispose with gain/loss, depreciation board preview, deferred revenue/expense reuse the same engine.
- **ERPNext**: depreciation schedules (straight line, double declining, written-down value, manual), finance books
  (separate tax book), asset movement (location/custodian), asset maintenance and repair (with capitalisation),
  asset value adjustment, split asset, asset capitalisation from items/services, scheduled daily job posting due
  depreciation.

What we lack: automatic posting, sale with invoice, declining balance/units of production, value adjustments
(additions, revaluation, impairment), life change, pause, split/partial disposal, custodian/location movement, tags and
physical verification, maintenance/warranty/insurance, a tax book, import of existing assets, forecast reports, and
creating an asset from a supplier invoice line.

---

## 2. Target design

### 2.1 Contra accounts become first-class (fixes the root cause properly, not only for assets)
- `accounts.is_contra` (boolean). `normalBalance` = opposite of the type's default when `is_contra = true`.
- A child account **inherits** its parent's normal balance (a child of the CREDIT folder `12102` is CREDIT).
- Changing `is_contra` is allowed only while the account has **no posted lines** (balances stay meaningful).
- Template: postable children under `12102` and `61109` per asset class (buildings, vehicles, furniture, computers,
  machinery). Account codes/names reviewed by the accountant (`// REVIEW:`).
- Contra accounts appear in reports under their parent with negative presentation (net book value is correct on
  the balance sheet). Verify the current trial balance / balance sheet code already nets them.

### 2.2 Setup wizard
"Set up fixed assets" creates, in one transaction and only where missing: the postable accounts above, default
categories with useful lives (values proposed, **accountant confirms** — no tax rule is invented), and the mappings
`FIXED_ASSET_DISPOSAL_GAIN/LOSS`, `OPENING_BALANCE_EQUITY`. Idempotent; shows a diff before applying.

### 2.3 Depreciation engine
- Methods: straight line (exists), declining balance (rate or factor), units of production, manual schedule.
- Prorata convention per category: full month from acquisition month / next month / daily. (Which one Saudi practice
  expects → accountant.)
- Schedule is **computed, not stored as truth**: a preview board per asset; posted depreciation lines are the truth.
- Changes in estimate (life, salvage, method) are **prospective**: remaining book value spread over remaining life
  (IAS 8 treatment — accountant confirms).
- Monthly BullMQ job posts due depreciation per tenant for closed-to-date months up to "today", skipping locked periods
  and reporting skips; manual run stays available. Idempotent per (asset, period).

### 2.4 Lifecycle events (each posts through the existing posting service, never directly)
Acquisition (manual, from supplier invoice line, opening balance), capital addition, revaluation / impairment, life
change, pause/resume, transfer (location/custodian/cost centre — no GL unless cost centre changes), partial disposal /
split, sale with a tax invoice (through `SalesInvoiceService`, compliance pack handles ZATCA), write-off.

### 2.5 Controls
- Asset cost and accumulated depreciation accounts flagged **control accounts**: manual journals to them are blocked
  (WEAK-1 provides the generic mechanism).
- Reconciliation report: subledger NBV per account vs GL balance; any difference is a red alert.

---

## 3. Phases

| Phase | Goal | Tasks |
|---|---|---|
| 1 — Make it work | A fresh tenant can register, depreciate and dispose of an asset through the UI only | FA-1 … FA-6 |
| 2 — Make it reliable | Automatic posting, controls, reconciliation | FA-7 … FA-9 |
| 3 — Make it complete | Sale, methods, adjustments, pause, split, from supplier invoice | FA-10 … FA-16 |
| 4 — Make it impressive | Tags, verification, maintenance, tax book, import, forecast, dashboard | FA-17 … FA-23 |

Phase 1 is a **bug fix** (no approval needed beyond this plan). Phases 3–4 need an ADR approving Tier 2 scope.
