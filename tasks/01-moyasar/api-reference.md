# Moyasar — API reference notes (for the adapter)

Researched 2026-12-08 from the official docs. Written in our own words; the official pages are the source of truth.
Re-verify any item marked **(verify)** in sandbox before coding against it.

Index of every doc page (machine-readable): https://docs.moyasar.com/llms.txt · full bundle: https://docs.moyasar.com/llms-full.txt

## Environments and keys
- Base URL `https://api.moyasar.com/v1` — same host for test and live; the key prefix decides (`sk_test_`/`pk_test_`
  vs `sk_live_`/`pk_live_`). https://docs.moyasar.com/docs/getting-started/test-vs-live-environments.md
- Keys in dashboard → Settings → API Keys; live keys appear only after activation.
  https://docs.moyasar.com/docs/guides/dashboard/get-your-api-keys.md
- Secret-key rotation can keep the old key alive 1 h / 24 h / 7 days.
  https://docs.moyasar.com/docs/guides/dashboard/rotating-your-secret-key.md
- Live secret key can be restricted to allowed server IPs (401 `authentication_error` otherwise) **(verify)**.
  https://docs.moyasar.com/docs/guides/dashboard/setting-up-your-ip-whitelist.md
- Some transfer examples show host `apimig.moyasar.com` **(verify)**.

## Authentication
- HTTP Basic: secret key as username, empty password. https://docs.moyasar.com/docs/getting-started/authentication.md
- Publishable key only for creating payments/tokens from the browser. https://docs.moyasar.com/docs/api/authentication.md

## Amounts
- Integer in the smallest unit (halalas): 1000 = 10.00 SAR. Adapter converts with `Money.toMinorUnits()`; never floats.

## Payments
- `POST /payments` — `amount`, `currency`, `description`, `callback_url`, `metadata`, `given_id` (UUID idempotency),
  `source{type: creditcard|applepay|samsungpay|stcpay|token, …, manual, 3ds}`.
- `GET /payments/{id}` — always used to confirm state.
- Statuses: `initiated, paid, failed, authorized, captured, refunded, voided, verified`.
  https://docs.moyasar.com/docs/api/payments/payment-status-reference.md
- Declined payments return HTTP 201 with `status: failed`, reason in `source.message` / `source.response_code`.
- Capture `POST /payments/{id}/capture` (optional partial `amount`), void `POST /payments/{id}/void`
  (from authorized/paid/captured; paid only within ~2 h), refund `POST /payments/{id}/refund` (optional partial).
  https://docs.moyasar.com/docs/guides/payment-operations/index.md

## Hosted payment pages (what we send to customers)
- **Invoices** `POST /invoices`: `amount`, `currency`, `description` (required), `expired_at`, `success_url`,
  `back_url`, `callback_url` (paid notification), `metadata`, optional `phone` (Moyasar sends SMS only if configured).
  Response contains the hosted invoice URL. Fetch/list/cancel and status list **(verify)**.
  https://docs.moyasar.com/docs/guides/invoices/creating-invoices.md
- **Checkouts** `POST /checkouts` (enabled per account by Moyasar): `amount`, `success_url` (required),
  `payment_methods`, `schemes`, `expires_at` (default 24 h, max 30 days), `metadata` (≤ 30 keys).
  Statuses `open, completed, expired, canceled`; up to 10 attempts. `GET /checkouts/{id}`.
  https://docs.moyasar.com/docs/guides/hosted-checkouts/create-a-checkout.md

## Webhooks
- Register in dashboard (Settings → Webhooks) or `POST /webhooks` with `url`, `shared_secret`, `events`.
  A `webhook_verification` event carries a 6-digit code that must be submitted to verify (code expires ~30 min).
  https://docs.moyasar.com/docs/api/other/webhooks/create-webhook.md
- Events: `payment_paid, payment_failed, payment_refunded, payment_voided, payment_authorized, payment_captured,
  payment_verified` (+ card auth events). Payload: `id, type, created_at, secret_token, account_name, live, data`.
- **No HMAC header** — only `secret_token` in the body. Retries: up to 5 more after 1 min, 10 min, 30 min, 1 h, 2 h.
  https://docs.moyasar.com/docs/api/other/webhooks/webhook-reference.md
- Attempts API (useful for support screen): https://docs.moyasar.com/docs/api/other/webhooks/attempts/list-attempts.md

## Idempotency, errors, pagination
- `given_id` (UUID) in the JSON body for payments and payouts; reuse with different data → 400 `used_given_id`.
  https://docs.moyasar.com/docs/api/idempotency.md
- Error body `{type, message, errors}`; types `validation_error, invalid_request_error, authentication_error,
  record_not_found, rate_limit_error (429), account_inactive_error (405), api_error`.
  https://docs.moyasar.com/docs/api/errors.md
- Lists use `page` and `meta{current_page,next_page,total_pages,total_count}`.

## Settlements
- `GET /transfers` (aggregation merchants): `amount, fee, tax, reference, transaction_count`, page size 40.
  https://docs.moyasar.com/docs/api/other/transfers/list-transfers.md
- Settlement CSV columns: `payment_id, description, scheme, source, type, currency, amount, net_amount, fee, vat,
  total_fee, transaction_date` + metadata columns; line types pay/refund/void/fee/chargeback/….
  https://docs.moyasar.com/docs/guides/settlements/file-format.md
- Settlement cadence twice weekly; `balance_transferred` notification exists **(verify)**.

## Test data
- Cards: https://docs.moyasar.com/docs/guides/card-payments/test-cards.md (mada `4201320111111010` paid,
  `4201320000311101` insufficient funds; Visa `4111111111111111` paid; MC `5421080101000000` paid; unlisted numbers fail).
- Apple Pay sandbox outcome depends on amount ranges **(verify)**: https://docs.moyasar.com/docs/guides/apple-pay/testing.md

## Go live
- https://docs.moyasar.com/docs/getting-started/go-live-checklist.md — swap keys, HTTPS, verify each payment
  server-side, store payment ids, reachable callback/webhook URLs, allowed IPs.

## Store per payment (reconciliation)
Moyasar `id`, our `given_id`, `status`, `amount` (minor), `currency`, `source.type`, scheme, `response_code`,
`message`, `metadata.linkId`, `metadata.invoiceId`, invoice/checkout id, webhook event `id`, settlement id when known.
