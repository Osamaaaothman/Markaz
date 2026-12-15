# Epic MOY — Moyasar online payments

Depends on: ADDON Phase 1. Branch prefix `feat/addon-moyasar-*`. References: `README.md`, `api-reference.md`.

---

### MOY-1 · Moyasar sandbox account and credentials
**Type:** Task · **Priority:** Highest · **Estimate:** 1 SP · **Depends on:** — · **Labels:** credentials, osama

**User story:** As the developer, I need a Moyasar test account and test keys, so that the adapter is built and tested
against the real sandbox, not against guesses.

**How (Osama):** register at https://dashboard.moyasar.com/register/new → Settings → API Keys → copy `sk_test_` and
`pk_test_` → put them in the local `.env` (`MOYASAR_TEST_SECRET_KEY`, never committed) and in CI secrets.
Ask Moyasar support to enable **hosted checkout** and **invoices** on the test account and whether a CR is needed.

**Acceptance criteria:** a `curl -u sk_test_…: https://api.moyasar.com/v1/payments` returns 200.

---

### MOY-2 · Sandbox discovery spike (unverified details)
**Type:** Spike · **Priority:** Highest · **Estimate:** 2 SP · **Depends on:** MOY-1

**User story:** As the developer, I want to confirm every detail the docs left unclear, so that the adapter is not
built on assumptions.

**Deliverable:** recorded fixtures + a note in `api-reference.md` answering: invoice response field for the URL,
invoice statuses and cancel endpoint, `shared_secret` vs `secret_token`, verification-code flow, transfers host,
checkout availability, behaviour of an expired invoice that is paid late.

---

### MOY-3 · Moyasar adapter (PaymentGatewayPort)
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** MOY-2, ADDON-2, ADDON-5

**User story:** As the ERP, I want a Moyasar adapter that speaks our payment-gateway language, so that the rest of the
system never knows Moyasar's field names, units or statuses.

**Scope**
- `packages/integrations/moyasar`: `MoyasarPaymentGateway`, `moyasar.mapper.ts`, `moyasar.manifest.ts`.
- Operations: `testConnection` (GET payments page 1), `createPaymentLink` (invoice or checkout per config),
  `getPayment`, `findPaymentsForLink`, `refund`, `listSettlements` (transfers), `verifyWebhook`, `parseWebhook`.
- Halalas ↔ `Money` conversion in one function with tests (incl. 0.01, 1, 99999999.99).
- Status mapping table → `PENDING | PAID | FAILED | AUTHORIZED | REFUNDED | PARTIALLY_REFUNDED | VOIDED | EXPIRED`.
- Error mapping → `IntegrationError` codes.

**Acceptance criteria**
- The payment-gateway contract suite passes on recorded fixtures.
- `RUN_SANDBOX_TESTS=1` smoke: create link → pay with test card via API → `getPayment` returns PAID → refund half →
  PARTIALLY_REFUNDED.
- No Moyasar type is exported from the package except the adapter class and manifest.

---

### MOY-4 · Payment links domain (create, cancel, expire)
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** MOY-3, ADDON-8

**User story:** As a salesperson, I want to create a payment link for an invoice with one click, so that the customer
can pay by mada or Apple Pay immediately.

**Scope**
- Migration `payment_links` (`id, company_id, sales_invoice_id, party_id, connection_id, amount, currency, status,
  external_id, url, expires_at, created_by, paid_payment_id`), CHECK amount > 0.
- `PaymentLinkService.create` — amount = outstanding (re-computed with `packages/core/src/payments/outstanding.ts`),
  refuses `INVOICE_NOT_POSTED`, `NOTHING_OUTSTANDING`, `CURRENCY_NOT_SUPPORTED`, one OPEN link per invoice (cancel
  first). Idempotent by request key.
- Cancel and expire (job marks expired links; late payment still recorded, see MOY-5).
- Optional company setting "Create a payment link when an invoice is posted" via outbox topic `invoice.posted`.

**Acceptance criteria**
- Given a posted invoice with 1,150.00 outstanding, when a link is created, then Moyasar receives amount 115000 and
  currency SAR, and the link appears on the invoice.
- Two clicks at the same time create one link (concurrency test).
- A link can never be for more than the outstanding amount at creation time.

---

### MOY-5 · Record payments automatically (webhook + polling)
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** MOY-4, ADDON-6, ADDON-7

**User story:** As an accountant, I want a customer's online payment to appear as a receipt settled against the right
invoice, so that I never type it in by hand and never record it twice.

**Scope**
- Handler for `payment_paid` and the polling path; always re-reads the payment.
- Checks: amount, currency, `metadata.linkId`, link belongs to this company/connection.
- `PaymentService.create` with clearing account, allocation to the invoice, `source: GATEWAY`, idempotency key =
  Moyasar payment id. If the invoice was meanwhile paid another way → receipt stays **unallocated on account**
  (never over-allocates) and an alert asks the accountant to refund or allocate.
- Link → `PAID`; external link payment ↔ receipt.

**Acceptance criteria**
- The same payment delivered by webhook 3 times and found by polling once creates exactly one receipt.
- A payment whose amount differs from the link is not posted; the link shows `NEEDS_REVIEW`.
- Trial balance stays balanced; AR control equals the sub-ledger after the receipt (existing reconciliation test).

---

### MOY-6 · Invoice PDF, email and statement show the payment link
**Type:** Story · **Priority:** High · **Estimate:** 3 SP · **Depends on:** MOY-4

**User story:** As a customer receiving an invoice, I want a "Pay now" button and QR code, so that I can pay from my phone.

**Acceptance criteria**
- Invoice PDF (AR and EN) shows a "Pay online" QR (separate from the ZATCA QR, clearly labelled) when an OPEN link exists.
- Invoice email template includes the button; customer statement lists open links.
- The ZATCA QR is unchanged (regression test on the export).

---

### MOY-7 · Refund to card from a credit note
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** MOY-5

**User story:** As an accountant, I want to refund a customer to the card they paid with when I issue a credit note,
so that refunds are fast and the ledger records them correctly.

**Scope**
- Button on credit note detail when the original invoice was paid by a gateway payment.
- Amount ≤ min(credit note gross, unrefunded gateway amount). Idempotency = credit note id.
- On success: payment (direction PAYMENT) from clearing account allocated to the credit note. On failure: nothing posted.

**Acceptance criteria**
- Partial refund works; a second refund beyond the paid amount is refused `REFUND_EXCEEDS_PAYMENT`.
- A vendor timeout leaves no posting and the retry does not refund twice (fixture test).

---

### MOY-8 · Gateway settlement reconciliation
**Type:** Story · **Priority:** Medium · **Estimate:** 8 SP · **Depends on:** MOY-5, decision "gateway accounting"

**User story:** As an accountant, I want Moyasar's payouts imported with their fees and VAT, so that the clearing
account goes to zero and the bank matches.

**Scope**
- `gateway_settlements` + lines from the transfers API, or upload of the settlement CSV (same parser output).
- Match lines to recorded receipts by payment id; unmatched lines listed.
- Post (setting, default off): Dr bank, Dr `PAYMENT_GATEWAY_FEES`, Dr `VAT_INPUT` / Cr clearing. `// REVIEW:`.

**Acceptance criteria**
- After posting all settlements of a period, the clearing account balance equals receipts not yet settled.
- Re-importing the same settlement is a no-op.

---

### MOY-9 · Payment links list and dashboard tile
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** MOY-4

**User story:** As a sales manager, I want to see open, paid and expired links, so that I can follow up unpaid customers.

**Acceptance criteria:** paged list with filters (status, customer, date), resend action, dashboard tile "Collected online this month".

---

### MOY-10 · Moyasar documentation and support runbook
**Type:** Task · **Priority:** Medium · **Estimate:** 1 SP · **Depends on:** MOY-3..8

**Acceptance criteria:** `packages/integrations/moyasar/README.md` (setup, go-live, troubleshooting: unverified webhook,
key mismatch, IP allow-list, late payment on expired link) in English; user help text in AR/EN.
