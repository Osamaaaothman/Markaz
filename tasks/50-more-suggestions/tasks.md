# Epic NEXT — New sections and improvements

---

### NEXT-1 · VAT return from the ledger
**Type:** Story · **Priority:** Highest · **Estimate:** Spike 2 SP + 8 SP · **Labels:** zatca, accountant

**User story:** As an accountant, I want the VAT return boxes calculated from posted documents for a period, so that I copy
the figures to the ZATCA portal with confidence and keep the evidence.

**Scope:** spike obtains the **current official ZATCA VAT return form** and box definitions (never from memory); tax code →
box mapping table (configurable, seeded, `// REVIEW:` accountant); return document per period (draft → final) with
drill-down per box; final return locks the period for VAT-affecting postings; corrections in a later return.

**Acceptance criteria:** totals reconcile to the VAT control accounts; export PDF/Excel in AR/EN; locking enforced.

---

### NEXT-2 · Bank statement import and reconciliation
**Type:** Story · **Priority:** Highest · **Estimate:** 13 SP

**User story:** As an accountant, I want to import my bank statement and match it to recorded receipts and payments, so that
I finish the monthly reconciliation in minutes.

**Scope:** import CSV/XLSX with column mapping saved per bank, OFX, CAMT.053, MT940 (verify Saudi banks' export formats
with real samples from Osama); `bank_statement_lines`; auto-match by amount/date/reference; rules ("contains STC → expense
account X"); create missing entries from unmatched lines (through posting service); reconciliation report with
statement balance vs book balance.

**Acceptance criteria:** re-importing the same file does not duplicate lines (hash); matched lines can be unmatched;
reconciled entries flagged; tests with sample files.

---

### NEXT-3 · Price lists and discount rules (Tier 2)
**Estimate:** 8 SP
**User story:** As a sales manager, I want price lists per customer group and quantity breaks, so that the right price
appears automatically. **Acceptance:** list per currency, validity dates, item/group prices, quantity breaks, customer
assignment; used by sales documents, POS and e-commerce sync; manual override permission-controlled.

---

### NEXT-4 · Credit limits and payment terms enforcement
**Estimate:** 5 SP
**User story:** As a finance manager, I want sales blocked or warned when a customer exceeds the credit limit or has overdue
invoices, so that bad debt stays low. **Acceptance:** limit + terms on the party; check on order/invoice (warn or block —
setting); manager override with reason, audited; due dates computed from terms.

---

### NEXT-5 · Recurring invoices and bills (Tier 2)
**Estimate:** 5 SP
**Acceptance:** template + schedule (monthly, quarterly, yearly, custom); creates drafts or posts automatically (setting);
end date or count; each generated document linked to the template; failures notified; ZATCA handled by the normal flow.

---

### NEXT-6 · Budgets vs actuals (Tier 2)
**Estimate:** 5 SP
**Acceptance:** budget per fiscal year by account (and cost centre) by month; import from Excel; report actual vs budget
with variance %; copy last year's actuals as a starting budget.

---

### NEXT-7 · Project / job costing (Tier 2)
**Estimate:** 13 SP
**Acceptance:** project dimension on documents and journal lines; project budget; profitability report (revenue, cost,
margin); timesheet entry optional later; retention on contractor invoices → **DECISION NEEDED** (accounting and ZATCA
treatment) before building.

---

### NEXT-8 · Customer portal (Tier 2)
**Estimate:** 8 SP · **Depends on:** MOY (online payment)
**Acceptance:** magic-link access per customer contact; statement, invoices (PDF/XML), payments; pay open invoices via the
payment gateway add-on; strict tenant and party isolation tests; rate-limited.

---

### NEXT-9 · AI supplier bill capture (Tier 3)
**Estimate:** 8 SP · **Labels:** ai, osama
**Acceptance:** upload/photo → extraction (supplier, VAT number, date, lines, VAT) → **draft** supplier invoice for human
review, never auto-posted; confidence per field; provider choice and data-residency → **DECISION NEEDED**.

---

### NEXT-10 · Demo company generator
**Estimate:** 5 SP
**Acceptance:** one command/button creates a tenant with a realistic year of data (through services, so books balance);
AR/EN names; reset nightly option for the sales demo server; never runs against a production tenant.

---

### NEXT-11 · Exchange rates provider
**Estimate:** 3 SP
**Acceptance:** `ExchangeRatePort`; daily job fetching rates from a pinned provider (e.g. Frankfurter/ECB — note: SAMA has no
public API; provider choice → **DECISION NEEDED**); manual override; rate date stored on each document; revaluation of open
foreign-currency balances is a separate accountant decision.

---

### NEXT-12 · Multi-step approvals (B6, Tier 2)
**Estimate:** 8 SP
**Acceptance:** rules by document type, amount, branch → ordered approvers; approve/reject with comment; notifications;
approval history in the audit log; posting blocked until approved.

---

### NEXT-13 · Dunning (payment reminders)
**Estimate:** 5 SP · **Depends on:** WA/SMS add-ons (optional)
**Acceptance:** reminder levels by days overdue with templates (AR/EN); email always, WhatsApp/SMS if add-on active; opt-out
per customer; log on the party timeline.

---

### NEXT-14 · Document template designer (Tier 2)
**Estimate:** 8 SP
**Acceptance:** choose layout, logo, colours, fields, footer per document type; bilingual output; ZATCA-mandatory fields
cannot be removed (compliance pack declares them); live preview.

---

### NEXT-15 · Hijri date display check
**Estimate:** 1 SP
**Acceptance:** optional Hijri date beside Gregorian on documents and pickers using `Intl` `islamic-umalqura`; stored dates
remain Gregorian; verify output against a trusted calendar for sample dates.

---

### NEXT-16 · Polish epic for existing sections
**Estimate:** 13 SP (split per item)
**Acceptance:** global search (Ctrl+K), report drill-down, saved filters and scheduled report emails, bulk actions, document
activity timeline (read-only from audit), duplicate document, party statement share — each a separate story with AR/EN.
