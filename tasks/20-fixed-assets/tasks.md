# Epic FA — Fixed assets fix and rebuild

Conventions: estimates in story points (1 SP ≈ half a day). `// REVIEW:` marks accounting judgements the accountant
must sign off. Every task touching posting must keep the database-level balance check and period locks intact.

---

## Phase 1 — Make it work (bug fix)

### FA-1 · Contra accounts and inherited normal balance
**Type:** Bug · **Priority:** Highest · **Estimate:** 5 SP · **Labels:** accounting, root-cause

**User story:** As an accountant, I want to create an accumulated depreciation account under the contra folder, so that
I can create depreciable asset categories at all.

**Scope:** `accounts.is_contra` column (migration, hand-written — never use a real DB as shadow); a child inherits the
parent's normal balance; `is_contra` editable only while the account has no posted lines; DTO accepts `isContra`
(still rejects raw `normalBalance`); account form gets a "Contra account" switch with help text (AR/EN).

**Acceptance criteria:**
- Given folder `12102` is CREDIT, when I create a child through the UI, then the child is CREDIT and appears in the
  category's accumulated depreciation dropdown.
- Given an account with posted lines, when I toggle contra, then the API returns `ACCOUNT_HAS_POSTINGS` (translated).
- Given the trial balance and balance sheet, then a contra asset reduces the asset group total (verify the existing
  report code; fix if it does not).
- Existing accounts keep their current normal balance (migration is additive).

**Touches:** `packages/db/prisma/schema.prisma`, new migration, `packages/core/src/accounting/chart-of-accounts.service.ts`,
`apps/api/src/accounting/dto/*`, `apps/api/src/accounting/accounting.controller.ts`,
`apps/web/src/features/accounting/**` (account form), `locales/{ar,en}`.

---

### FA-2 · Postable asset accounts in the CoA template
**Type:** Bug · **Priority:** Highest · **Estimate:** 2 SP · **Depends on:** FA-1

**User story:** As a new customer, I want the default chart to contain postable accumulated depreciation and
depreciation expense accounts, so that fixed assets work out of the box.

**Scope:** postable children under `12102` (CREDIT, contra) and `61109` per asset class; template version bump;
existing tenants get them only through the setup wizard (FA-4), never by silent data migration.

**Acceptance criteria:** fresh tenant seeded from the template has at least one postable account in each dropdown of the
category form; account codes/names marked `// REVIEW:` for the accountant.

**Touches:** `packages/db/prisma/coa-template.json`, template loader, seed tests.

---

### FA-3 · Readiness check and banner for fixed assets
**Type:** Story · **Priority:** High · **Estimate:** 3 SP · **Depends on:** FA-1

**User story:** As a user opening Fixed Assets, I want to see exactly what is missing (accounts, categories, mappings)
with a button to fix each item, so that I never meet `MAPPING_MISSING` at the last step.

**Acceptance criteria:** readiness endpoint returns a checklist (cost accounts, contra accounts, expense accounts,
`FIXED_ASSET_DISPOSAL_GAIN/LOSS`, `OPENING_BALANCE_EQUITY`, at least one category); banner on list and form pages; all
texts translated; register/dispose buttons explain why they are disabled.

**Touches:** `packages/core/src/setup/setup-status.service.ts` (move the asset keys out of `OPTIONAL_KEYS` *for this
module's readiness only*), `apps/api/src/fixed-assets/**`, `apps/web/src/features/fixed-assets/**`.

---

### FA-4 · "Set up fixed assets" wizard
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** FA-1, FA-2, FA-3

**User story:** As an owner, I want one guided step that creates the missing accounts, default categories and mappings,
so that I can start registering assets in minutes.

**Acceptance criteria:**
- Shows a preview (what will be created, what already exists); applies in one transaction; idempotent.
- Default categories with proposed useful lives are **editable before applying**; no life is presented as a tax rule.
- Writes audit records through the audit contract; mappings through the mapping service.

---

### FA-5 · Real-path end-to-end tests
**Type:** Task · **Priority:** Highest · **Estimate:** 3 SP · **Depends on:** FA-1..FA-4

**User story:** As Osama, I want tests that go through the same API path as a customer, so that this class of bug is caught
before release.

**Acceptance criteria:** e2e: fresh tenant → wizard → category → asset → depreciation run → disposal, using only API
calls (no Prisma-created accounts); `scripts/check-fixed-assets.mjs` fixture rewritten to use the API; a lint/test rule
(WEAK-14) forbids creating accounts with Prisma in fixed-asset tests.

---

### FA-6 · Browser check on the real backend (AR and EN)
**Type:** Task · **Priority:** High · **Estimate:** 2 SP · **Depends on:** FA-5

**Acceptance criteria:** the full flow clicked through in the browser in both languages and directions; screenshots
attached to the PR; no untranslated keys; numbers formatted per locale.

---

## Phase 2 — Make it reliable

### FA-7 · Automatic monthly depreciation job
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** Phase 1

**User story:** As an accountant, I want depreciation posted automatically each month, so that the books are right at
period close without anyone remembering.

**Acceptance criteria:**
- BullMQ repeatable job per tenant (setting: on/off, day of month); posts all due months up to the last completed
  month; idempotent per (asset, period) via unique constraint.
- Locked periods are skipped and reported in a run log with a notification to the accountant.
- Manual run remains; both use the same service.

**Touches:** `packages/core/src/fixed-assets/depreciation*.ts`, `apps/worker/**` (job registration), settings UI.

---

### FA-8 · Control accounts for asset cost and accumulated depreciation
**Type:** Story · **Priority:** High · **Estimate:** 2 SP · **Depends on:** WEAK-1

**Acceptance criteria:** accounts used by asset categories are flagged control accounts automatically; manual journal
lines to them are rejected with a translated reason; the fixed-asset service posts normally.

---

### FA-9 · Subledger vs GL reconciliation report
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP

**User story:** As an auditor, I want to see that the asset register agrees with the general ledger, so that I can trust
the balance sheet.

**Acceptance criteria:** per account: register cost / accumulated depreciation vs GL balance at a date; differences
highlighted with drill-down to the entries; export to Excel/PDF.

---

## Phase 3 — Make it complete (needs Tier 2 ADR)

### FA-10 · Sell an asset with a tax invoice
**Type:** Story · **Priority:** High · **Estimate:** 8 SP · **Labels:** accountant, zatca

**User story:** As a user, I want to sell an asset to a customer and issue a proper tax invoice, so that the sale, VAT and
gain/loss are recorded together.

**Scope:** "Sell" action → creates a sales invoice through `SalesInvoiceService` (compliance pack signs/clears) with a
non-stock line linked to the asset; on posting, the asset service derecognises cost and accumulated depreciation
(depreciation up to sale date first) and books gain/loss. Proceeds go to the invoice's receivable, not to the asset.

**Acceptance criteria:** one invoice + one disposal entry, linked both ways; voiding the invoice reverses the disposal
(through reversing entries); VAT treatment of asset sales confirmed by the accountant (`// REVIEW:`).

---

### FA-11 · Declining balance and units of production methods
**Type:** Story · **Priority:** Medium · **Estimate:** 5 SP

**Acceptance criteria:** declining balance (rate or factor, optional switch to straight line when higher); units of
production (expected units, per-period usage entry); schedule preview for every method; rounding residue absorbed in
the last period so total depreciation equals depreciable amount exactly (Decimal, no floats).

---

### FA-12 · Capital additions and change in estimates
**Type:** Story · **Priority:** Medium · **Estimate:** 5 SP

**User story:** As an accountant, I want to add a capital improvement or change the remaining life/salvage, so that future
depreciation reflects reality.

**Acceptance criteria:** addition posts cost increase (from supplier invoice or journal); change is prospective from the
effective month; history timeline on the asset; previous posted depreciation untouched.

---

### FA-13 · Revaluation and impairment
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP · **Labels:** accountant

**Acceptance criteria:** impairment loss to P&L; revaluation surplus to equity (revaluation model, if the accountant
approves offering it at all); new mapping keys proposed by the wizard; `// REVIEW:` on all treatments.

---

### FA-14 · Pause and resume depreciation
**Type:** Story · **Priority:** Low · **Estimate:** 2 SP

**Acceptance criteria:** paused months are skipped by the job; resume either extends the end date or spreads over the
remaining life (option per pause, accountant confirms default).

---

### FA-15 · Partial disposal and split of multi-quantity assets
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP

**Acceptance criteria:** an asset with quantity N can be split into two assets with proportional cost and accumulated
depreciation (sums preserved exactly); partial disposal = split then dispose.

---

### FA-16 · Create assets from a supplier invoice line
**Type:** Story · **Priority:** High · **Estimate:** 5 SP

**User story:** As a purchaser, I want to mark a supplier invoice line as a fixed asset, so that the asset is registered
with the right cost and supplier without re-typing.

**Acceptance criteria:** line account = category cost account; on posting the invoice, a draft asset is created (or N
assets for quantity N, option) linked to the invoice; VAT stays on the invoice (input VAT recoverable per normal rules).

---

## Phase 4 — Make it impressive

### FA-17 · Asset tags with barcode/QR and label printing
**Estimate:** 3 SP · **Depends on:** print agent
Acceptance: tag number sequence via the numbering contract; labels printed through `apps/print-agent` or PDF sheet;
scanning a tag opens the asset.

### FA-18 · Location, custodian and transfer history
**Estimate:** 3 SP
Acceptance: transfer records (date, from/to location, custodian, cost centre); cost-centre change posts a reclass entry;
custodian handover document printable (AR/EN).

### FA-19 · Physical verification (stock-take of assets)
**Estimate:** 5 SP · **Depends on:** FA-17
Acceptance: verification session per location; scan tags from a phone browser; found / missing / unexpected lists;
missing assets can be written off through the normal disposal flow.

### FA-20 · Maintenance, warranty and insurance records
**Estimate:** 3 SP
Acceptance: maintenance log (cost linked to supplier invoice, optional capitalisation through FA-12); warranty and
insurance expiry reminders through the notification centre.

### FA-21 · Tax depreciation book (spike first)
**Estimate:** Spike 2 SP, then estimate · **Labels:** zatca, accountant
Acceptance (spike): official Saudi Zakat/income tax depreciation rules obtained from current ZATCA sources (asset
groups, rates, pooling method) — **never from memory**; decision on whether a second book is needed for Zakat.

### FA-22 · Import existing assets from Excel
**Estimate:** 3 SP
Acceptance: template download (AR/EN headers); validation preview with row errors; opening accumulated depreciation
posted against `OPENING_BALANCE_EQUITY` in one balanced entry; dry-run mode.

### FA-23 · Reports, forecast and dashboard widget
**Estimate:** 5 SP
Acceptance: asset register at a date, movement report (opening, additions, disposals, depreciation, closing per
category — the note format accountants use), depreciation forecast for the next 12/24 months, fully depreciated assets
still in use; dashboard widget (NBV by category, next month's depreciation).
