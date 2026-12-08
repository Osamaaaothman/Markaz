# 02 — Tap Payments (second payment-gateway adapter)

Add-on key: `tap` · Capability: `PaymentGatewayPort` · Entitlement: `addon.payments` (same as Moyasar — the customer
buys "online payments" and chooses the gateway).

## Why a second gateway

- It proves the port is right: if Tap fits `PaymentGatewayPort` without touching `packages/core/src/online-payments`,
  the abstraction is sound (two implementations justify an interface, CLAUDE.md §7).
- Customers already contracted with Tap (common in the Gulf, also KW/BH/OM for later markets) can use it.
- Tap offers **Tabby and Tamara** (buy now, pay later) and STC Pay through the same API.
- Tap signs webhooks with **HMAC-SHA256** (`hashstring` header), which is stronger than Moyasar's body token.

## Differences the adapter hides

| Topic | Moyasar | Tap |
|---|---|---|
| Amount unit | integer halalas | **decimal major units** (SAR 2 dp, KWD 3 dp) — biggest trap |
| Auth | Basic (key as username) | `Authorization: Bearer sk_…` |
| Idempotency | `given_id` UUID in body | `reference.idempotent` string, 24 h window |
| Payment link | `/invoices` or `/checkouts` | `/v2/invoices` (returns `url`), modes INVOICE/PAY/INVOICEPAY |
| Webhook registration | dashboard/API, one URL | **per request** `post.url` |
| Webhook security | `secret_token` in body | `hashstring` HMAC over labelled fields |
| Settlement | transfers API / CSV | payouts list + ZIP download (fees in Summary sheet) |
| Errors | `{type,message,errors}` | `{errors:[{code,description}]}` or `{error:{…}}` — handle both |

## Where it touches the project

Only `packages/integrations/tap/**` and its registration in `apps/api/src/addons/addons.module.ts`, plus
`apps/web/src/locales/{ar,en}/addon-tap.json`. **If any other file must change, the port is wrong — stop and fix the
port in a separate task.**

## Configuration

| Setting | Sandbox | Production |
|---|---|---|
| Secret key | `sk_test_…` | `sk_live_…` (prefix guard; Tap error 1101 on mismatch) |
| Merchant id | from Tap dashboard → Accounts → Operators → MERCHANT | same |
| Payment methods on links | VISA, MASTERCARD, MADA, APPLE_PAY (+ TABBY, TAMARA if enabled) | same |
| Webhook | `post.url` = connection webhook URL on every create call | same |

Go-live (Tap's own list): live keys, production `post.url`/`redirect.url`, one live transaction per method, request
an Integration Review with Tap. https://developers.tap.company/docs/recommendations-best-practices.md

## API reference notes (own words, verify items marked)

- Base `https://api.tap.company/v2`, same host for test/live. https://developers.tap.company/reference/create-a-charge.md
- Invoices `POST /invoices`: `due`, `expiry` (epoch — seconds vs milliseconds inconsistent, **verify**), `customer`,
  `order{amount,currency,items}`, `payment_methods`, `post.url`, `redirect.url`, `reference`, `metadata`; response
  `id (inv_…)`, `url`, `status`. https://developers.tap.company/reference/create-an-invoice.md
- Charges `GET /charges/{id}`; list `POST /charges/list` (cursor `starting_after`, limit ≤ 50).
  https://developers.tap.company/reference/list-all-charges.md
- Refunds `POST /refunds`: `charge_id, amount, currency, reason, reference.idempotent, post.url`; status codes
  000 refunded, 100 pending… https://developers.tap.company/reference/create-a-refund.md
- Webhook `hashstring` = HMAC-SHA256(secret key, `x_id…x_amount…x_currency…x_gateway_reference…x_payment_reference…
  x_status…x_created…`), amount formatted to currency decimals; invoices use `x_updated` instead of gateway/payment
  refs. Retry policy undocumented — rely on polling. https://developers.tap.company/docs/webhook.md
- Payouts `POST /payouts/list`, `POST /payouts/download` (ZIP: Summary/Charges/Refunds/Disputes).
  https://developers.tap.company/docs/payout-report.md
- Test cards and magic expiry dates (01/39 approved, 05/22 declined…): https://developers.tap.company/reference/testing-cards.md
- Error codes: https://developers.tap.company/reference/charge-response-codes.md
