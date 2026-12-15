# Epic WEAK — Hardening existing sections

---

### WEAK-1 · Control accounts
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Labels:** accounting, integrity

**User story:** As an accountant, I want accounts owned by a subledger (receivables, payables, inventory, VAT, fixed
assets) to reject manual journal lines, so that the subledger and the general ledger always agree.

**Scope:** `accounts.control_source` (null | AR | AP | INVENTORY | VAT | FIXED_ASSETS | BANK…); set automatically when an
account is mapped to a control mapping key; manual journal service rejects lines on control accounts; posting calls
from modules pass their source and are allowed; an admin-only override with mandatory reason, audited (accountant
decides whether the override exists at all).

**Acceptance criteria:**
- Given AR control account, when a user posts a manual journal to it, then `CONTROL_ACCOUNT_MANUAL_POSTING` (translated).
- Given a sales invoice, when posted, then it posts to AR normally.
- Existing manual entries on those accounts are listed in a one-time report (not changed).

**Touches:** schema + migration, `packages/core/src/accounting/journal*.ts`, mapping service, account form badge.

---

### WEAK-2 · First-run setup: recommended configuration and module readiness
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP

**User story:** As a new customer, I want the setup to propose every account mapping and setting each module needs and show
readiness per module, so that nothing fails at first use.

**Acceptance criteria:**
- One readiness endpoint aggregating per-module checks (sales, purchases, inventory, fixed assets, POS, payroll if any).
- "Apply recommended" proposes mappings from the CoA template; every optional key that a feature needs at runtime is
  proposed, with explanation; nothing applied without preview.
- Dashboard shows a readiness card until all green.

**Touches:** `packages/core/src/setup/**`, setup UI, each module's readiness provider.

---

### WEAK-3 · ZATCA go-live readiness
**Type:** Epic-sized story · **Priority:** Highest · **Estimate:** 13 SP · **Labels:** zatca, osama

**User story:** As Osama, I want the e-invoicing flow proven against ZATCA's Simulation environment with a real taxpayer
account and monitored in production, so that I can sell to Saudi businesses without risk of penalties.

**Scope:**
1. Onboarding in Simulation with Osama's (or a pilot customer's) Fatoora account — **How (Osama):** log in to the Fatoora
   portal, generate an OTP for the Simulation environment, run onboarding in the app.
2. Clearance (B2B) and reporting (B2C) with every invoice type and credit/debit notes; results archived.
3. B2C reporting deadline monitor: alert when a simplified invoice is not reported within the required window (verify
   the current deadline in official documentation before coding).
4. Resolve the pending void decision (D-VOID-2) — **DECISION NEEDED**, not implemented before the answer.
5. EGS unit per branch/device decision (needed by POS).

**Acceptance criteria:** written test log with ZATCA responses for each scenario; monitoring alert visible in the app and
in ops alerting (WEAK-5); no private key or CSID ever logged.

---

### WEAK-4 · Backups meeting RPO 1 h, rehearsed restore, key backup
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Labels:** ops

**User story:** As a customer, I want to lose at most one hour of data in a disaster and have it restored, so that I can
trust the system with my books.

**Acceptance criteria:**
- Continuous WAL archiving or hourly base+incremental (per `docs/12-OPS-AND-DEPLOYMENT.md`), encrypted, off-site.
- Documented restore procedure; quarterly restore drill script that restores into a scratch instance and runs integrity
  checks (balances, sequence gaps, audit chain).
- Backup of the encryption keys (`INTEGRATIONS_KEY_ENCRYPTION_KEY`, ZATCA key encryption key) kept separately from data
  backups; restore without them is tested to fail loudly, not silently.
- Attachments storage included.

---

### WEAK-5 · Metrics, health and alerting (B11)
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Labels:** ops

**Acceptance criteria:** health endpoint covers DB, Redis, queue lag, ZATCA reachability, disk; metrics for request
latency, job failures, outbox backlog, webhook failures; alert rules (email/WhatsApp to Osama) for: backups failed,
queue stuck, ZATCA reporting overdue, disk > 80 %. New dependency (e.g. Prometheus exporter) → **DECISION NEEDED** first.

---

### WEAK-6 · Activation service (M8) completed
**Type:** Story · **Priority:** High · **Estimate:** 8 SP · **Depends on:** ADDON-2

**Acceptance criteria:** signed licence issue/renew/revoke; deployment verifies offline; grace period → read-only; add-on
entitlements in the same licence; admin console for Osama (create customer, add-ons, expiry).

---

### WEAK-7 · Document numbering formats
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP

**User story:** As an owner, I want to set prefixes and formats per document type, branch and fiscal year (e.g.
`INV-RYD-2027-00001`), so that our documents match our paper trail.

**Acceptance criteria:** format tokens (prefix, branch code, year, padding); change applies to the next number only;
gap-free guarantee of the numbering contract preserved; preview in settings.

---

### WEAK-8 · Protection for referenced master data
**Type:** Story · **Priority:** High · **Estimate:** 5 SP

**Acceptance criteria:** deleting a party/item/warehouse/tax code/account that is referenced returns a translated error
listing where it is used; "deactivate" is offered instead; deactivated records hidden from pickers but visible on old
documents; tax code rate cannot change once used (create a new code instead).

---

### WEAK-9 · REVIEW register and accountant sign-off
**Type:** Task · **Priority:** High · **Estimate:** 3 SP · **Labels:** accountant, osama

**User story:** As Osama, I want every `// REVIEW:` in the code listed with context in one document, so that an accountant
can sign them off in one session.

**Acceptance criteria:** script extracts all markers to `docs/review-register.md` (file, line, question, proposed
answer); CI fails if a marker has no register entry; sign-off status per entry.

---

### WEAK-10 · Performance fixture and report budgets
**Type:** Task · **Priority:** Medium · **Estimate:** 5 SP

**Acceptance criteria:** generator for a large tenant (e.g. 3 years, 200k invoice lines, 1M journal lines) in a throwaway
database; trial balance, ledger, aged receivables, VAT report measured; budget (e.g. < 3 s) per report; indexes added
where needed with `EXPLAIN` evidence.

---

### WEAK-11 · Full RTL/LTR click-through QA
**Type:** Task · **Priority:** High · **Estimate:** 5 SP

**Acceptance criteria:** checklist of every page × {AR-RTL, EN-LTR}: no missing keys, no mirrored-wrong icons, numbers
and dates correct, PrimeReact overrides physical CSS; automated missing-key check in CI; screenshots archived.

---

### WEAK-12 · Supplier VAT details on cash expense vouchers
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Labels:** accountant

**Acceptance criteria:** cash voucher lines with recoverable VAT capture supplier name, VAT number (format-validated),
invoice number/date and attachment; VAT report lists them; whether a tax invoice attachment is mandatory is confirmed
by the accountant.

---

### WEAK-13 · Inventory count gain/loss mappings proposed
**Type:** Bug · **Priority:** Medium · **Estimate:** 1 SP

**Acceptance criteria:** `COUNT_GAIN`/`COUNT_LOSS` (inventory count adjustments) are proposed by setup and checked by
inventory readiness; posting a count without them is impossible to reach from the UI.

---

### WEAK-14 · Test-path drift rule
**Type:** Task · **Priority:** High · **Estimate:** 2 SP

**Acceptance criteria:** documented rule in `docs/10-TESTING-RULES.md`: e2e tests create master data through the API only;
lint/grep check flags `prisma.account.create` (and similar) in e2e/QA scripts; existing offenders listed and fixed.

---

### WEAK-15 · Invoice email delivery verified end-to-end
**Type:** Task · **Priority:** Medium · **Estimate:** 2 SP · **Labels:** credentials

**Acceptance criteria:** send invoice by email with PDF + XML (if required) through the configured provider to a real
inbox; bounce/failure shown on the document; SPF/DKIM guidance for on-prem customers documented.
