# 01 — Moyasar (online payments add-on)

Add-on key: `moyasar` · Capability: `PaymentGatewayPort` · Entitlement: `addon.payments` · Priority: **first add-on**

## What the customer gets

- A **"Pay online" link on every sales invoice** (and on the customer statement): mada, Visa/Mastercard, Apple Pay,
  STC Pay, Samsung Pay. The link goes in the invoice email, the invoice PDF (QR code) and WhatsApp (add-on 05).
- When the customer pays, the ERP **records the receipt and settles the invoice by itself** — no manual entry.
- **Refunds** from the credit note screen go back to the same card.
- **Settlement reconciliation**: Moyasar pays the merchant twice a week, net of fees. The ERP books the fee and its VAT
  and moves the money from "gateway clearing" to the bank, so the bank reconciliation matches to the riyal.

## Why it is first

Public documentation (`llms.txt`), a true test mode with test keys and test cards, same host for test and live
(switch = key prefix), Basic auth, no SDK needed. It removes the most common manual job in a Saudi SME: chasing and
recording customer payments.

## Flows

### A. Payment link for an invoice
```
User clicks "Create payment link" (or auto on posting, company setting)
 → OnlinePaymentService.createLink(invoiceId)          [packages/core/src/online-payments]
     amount = invoice outstanding (never more), currency SAR only (v1)
     idempotency: given_id = UUIDv5(linkId)
 → adapter.createPaymentLink  → Moyasar POST /v1/invoices  (or /v1/checkouts if enabled on the account)
 → payment_links row (status OPEN, external id, url, expires_at) + external_links row
 → URL shown on the invoice page, added to PDF as QR, available to email/WhatsApp
```

### B. Customer pays
```
Moyasar webhook payment_paid  ─┐
Polling job (open links)      ─┴→ handler re-reads the payment from Moyasar (never trusts the body)
   checks: status paid, amount == link amount, currency, metadata.linkId matches
   → PaymentService.create({ direction: RECEIPT, party, cashAccount = PAYMENT_GATEWAY_CLEARING,
                             allocations: [invoice], reference: moyasar payment id }, idempotencyKey = paymentId)
   → link status PAID, external link to the receipt
```
Ledger effect (existing receipt posting, no new treatment): **Dr Payment gateway clearing / Cr Accounts receivable.**

### C. Settlement (payout)
```
Daily job: adapter.listSettlements(range)  (Moyasar transfers API — aggregation accounts) or CSV upload fallback
 → settlement row with lines (payment id, amount, fee, VAT, net)
 → SettlementService.post: Dr Bank (net) · Dr Gateway fees (fee) · Dr VAT input (fee VAT) / Cr Gateway clearing (gross)
```
`// REVIEW:` this treatment needs the accountant (fee VAT recoverability, fee account). Until confirmed, the add-on can
run with settlement posting **off** (clearing account is reconciled manually) — the go-live checklist says so.

### D. Refund
Credit note on an invoice paid online → "Refund to card" button → `adapter.refund` (idempotency by credit note id) →
payment (direction PAYMENT) from clearing account to the customer, allocated to the credit note.
Moyasar rule: void allowed within ~2 hours of a payment, refund afterwards; partial refunds allowed.

## Where it touches the project

| Area | File / module | Change |
|---|---|---|
| Ports | `packages/integrations/contract/src/ports/payment-gateway.port.ts` | new (ADDON-2) |
| Adapter | `packages/integrations/moyasar/**` | new |
| Domain | `packages/core/src/online-payments/` (new): `payment-link.service.ts`, `online-payment-handler.ts`, `gateway-settlement.service.ts` | new |
| Payments | `packages/core/src/payments/payment.service.ts` | **no change to posting**; called with a new `source: "GATEWAY"` field for traceability |
| Account mapping | `packages/core/src/inventory/account-mapping.service.ts`, `apps/web/src/features/inventory/use-account-mappings.ts` | new keys `PAYMENT_GATEWAY_CLEARING`, `PAYMENT_GATEWAY_FEES` |
| Sales | `packages/core/src/sales/sales-invoice.service.ts` (read only), `apps/api/src/sales/exports/sales-invoice-export.ts` | QR + link on PDF |
| Notifications | `apps/api/src/notifications/notification-templates.ts` | "Invoice with payment link" email template AR/EN |
| API | `apps/api/src/addons/moyasar/` (none needed beyond generic) + `apps/api/src/online-payments/online-payments.controller.ts` | new |
| Web | `apps/web/src/features/sales/*` invoice detail: "Payment link" panel; `features/payments/PaymentDetailPage.tsx`: gateway reference; `features/addons/` | new panels |
| DB | `payment_links`, `gateway_settlements`, `gateway_settlement_lines` | new migration |
| Permissions | `payment_link:create`, `payment_link:read`, `gateway_refund:create`, `gateway_settlement:post` | seed |

## Configuration (sandbox → production)

| Setting | Sandbox | Production |
|---|---|---|
| Secret key | `sk_test_…` | `sk_live_…` (enforced by prefix guard) |
| Publishable key | `pk_test_…` (only if the embedded form is used — v1 does not) | `pk_live_…` |
| Webhook shared secret | generated by ERP, pasted into Moyasar dashboard | same |
| Link type | `invoice` (default) or `checkout` (needs Moyasar to enable hosted checkout) | same |
| Link expiry | 7 days default (max 30 for checkout) | same |
| Auto-create link on posting | off | company choice |
| Settlement posting | off | on after accountant review |
| Allowed IPs (Moyasar dashboard) | — | server egress IP (checklist reminder) |

Go-live checklist (automatic): live key prefix · test call OK with live key · `PAYMENT_GATEWAY_CLEARING` mapped ·
webhook verified **or** polling on · at least one sandbox paid + refunded run recorded.
Manual: Moyasar account activated for live · Allowed IPs set · Apple Pay domain registered (if wanted).

## Risks and open points

- **Webhook authenticity is weak**: Moyasar sends a `secret_token` inside the body, no HMAC header. Mitigation: random
  per-connection token in the URL + `secret_token` check + **always re-fetch the payment by id** before acting.
- The docs name the secret `shared_secret` on create and `secret_token` in the payload — confirm in sandbox (MOY-2).
- Invoice fetch/list/cancel endpoints and invoice statuses were not in the pages read — confirm in sandbox (MOY-2).
- Settlement API is for aggregation accounts; direct-acquiring merchants may only have the CSV — CSV import is the
  fallback (MOY-8).
- Test account without a Saudi CR: not confirmed in the docs. Ask Moyasar before relying on it for demos.

```
DECISION NEEDED — Gateway accounting treatment
What:     Clearing account for collected-not-settled money; fee + fee VAT on settlement.
Why:      New posting pattern; CLAUDE.md §4 requires an accountant.
Options:  A) Clearing account + settlement entry (recommended, reconciles exactly)
          B) Post receipts straight to the bank, fees booked manually from the bank statement
Fallback: build A with settlement posting behind a setting, default off.
Blocking: no for links/receipts, yes for MOY-8 posting
```
