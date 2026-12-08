# 07 — Salla (online store channel)

Add-on key: `salla` · Capability: `CommerceChannelPort` · Entitlement: `addon.ecommerce` (Salla and Zid in one bundle)

## What the customer gets

- **Orders flow into the ERP by themselves**: every paid/confirmed Salla order becomes a customer (or the "Online
  customers" party), a **sales invoice with stock issued from the mapped warehouse**, and a receipt into the
  "Sales channel clearing" account.
- **Stock goes back to the store**: when stock changes in the ERP (receipt, sale, count, transfer), the store quantity
  for that SKU is updated within a minute — overselling stops.
- **Products and prices** can be pushed from the ERP to Salla (optional; many merchants prefer to manage the catalogue
  in Salla — so v1 is **SKU matching**, not catalogue ownership).
- **Cancellations and refunds** in Salla create the matching credit note and stock return.
- **Order status** updates go back to Salla when the delivery note / shipment is done.

## The one decision that must be taken first

```
DECISION NEEDED — Who issues the tax invoice for an online order
Why:      ZATCA requires exactly one tax invoice per sale. Salla can issue its own invoices; the ERP issues
          ZATCA-reported simplified invoices. If both do, the merchant reports the sale twice.
Options:  A) ERP is the invoicing system: the merchant turns off tax invoicing in Salla; the ERP issues the
             simplified (B2C) or standard (B2B) invoice and reports it to ZATCA. (recommended)
          B) Salla issues the tax invoice; the ERP records a "channel sale" without a ZATCA submission
             (needs accountant + tax advice, and a new non-ZATCA sales document type).
Blocking: yes for SAL-5
```

```
DECISION NEEDED — One app per customer or one public app
Why:      A Salla app has one webhook URL and one OAuth configuration; each customer runs its own ERP deployment.
          Published apps must use Easy Mode (tokens arrive by webhook).
Options:  A) Osama creates one PRIVATE app per customer in the Salla Partners portal pointing at that customer's
             ERP URL (no review, manual setup ~30 min per customer).  (recommended for the first customers)
          B) One PUBLIC app + Integration Relay (ADDON-14) that forwards events by merchant id.
On-premise without a public URL: only possible with B, or with a tunnel (e.g. Cloudflare Tunnel) on the customer side.
```

## Verified facts (docs.salla.dev, read 2026-12-08)

- OAuth: authorize `https://accounts.salla.sa/oauth2/auth`, token `https://accounts.salla.sa/oauth2/token`, user info
  `https://accounts.salla.sa/oauth2/user/info`; scope `offline_access` gives a refresh token.
  https://docs.salla.dev/authorization.md
- Easy Mode (required for published apps): tokens arrive in the **`app.store.authorize`** webhook
  (`data.access_token, refresh_token, expires, scope`). Access token ≈ **14 days**; refresh token **single-use,
  rotating, 1 month** — reusing one (even in parallel) revokes everything and forces reinstall → refresh under a lock.
- API base `https://api.salla.dev/admin/v2`, `Authorization: Bearer`. https://docs.salla.dev/versioning.md
- Demo stores from the Partners portal (Stores → Demo Stores); install from the app's "App Testing" section; demo-store
  OTP is `1111`. https://docs.salla.dev/partner-apis/create-app.md
- Webhooks: configured on the app (URL + secret + events); default security **signature**: header
  `X-Salla-Signature` = HMAC-SHA256(secret, raw body) hex, plus `X-Salla-Security-Strategy`. ~30 s timeout,
  3 retries ~5 min apart. Envelope `{event, merchant, created_at, data}`. https://docs.salla.dev/webhooks.md
- Relevant events: `order.created, order.updated, order.status.updated, order.cancelled, order.refunded,
  order.payment.updated, order.products.updated, order.shipment.created, product.created, product.deleted,
  product.price.updated, product.quantity.low, customer.created, customer.updated, invoice.created`, app events
  `app.installed, app.uninstalled, app.store.authorize, app.updated, app.subscription.*`.
- Orders: `GET /orders` with `from_date, to_date, status[], sort_by, page, per_page` — **paginate in order, pages are
  cached 15 min, use per_page ≤ 60**; `expanded=true` stopped on 1 Sep 2026 — use order details per order.
  https://docs.salla.dev/orders/list.md
- Update status `POST /orders/{id}/status` (`slug` or `status_id`, `note`, `restore_items`).
  https://docs.salla.dev/order-status/update-order-status.md
- Products `GET /products` (search by name or SKU), variants have their own SKUs and `stock_quantity`.
  Simple-product quantity write endpoint **not confirmed** (variant quantity endpoint exists). https://docs.salla.dev/product/list-product.md
- Rate limits: leaky bucket, **120 / 360 / 720 req/min** for Plus / Pro / Special merchants, then 1 req/s; customers
  endpoints 500 / 10 min; headers `X-RateLimit-Remaining`, `Retry-After`. https://docs.salla.dev/rate-limiting.md
- Publishing: review of install, onboarding, features, error handling, uninstall; scopes must be justified.
  https://docs.salla.dev/playbook/launch-grow/publish-app.md

## Mapping (Salla → ERP)

| Salla | ERP |
|---|---|
| Store (merchant id) | `integration_connections` row (+ default warehouse, price-includes-VAT flag, customer mode) |
| Customer | Party kind CUSTOMER, matched by `external_links`, then mobile, then email; or the shared "Online customers" party (setting) |
| Order line SKU | `items.sku` (match table `channel_item_links` for differing SKUs) |
| Order total, tax, shipping, discount | invoice lines; shipping = service line on `SHIPPING_REVENUE` revenue account; discount = negative line or per-line discount (depends on price-list epic NEXT-3) |
| Payment method (COD, card, bank transfer) | receipt into `SALES_CHANNEL_CLEARING` for prepaid; COD stays receivable until the courier settles |
| Status "completed/delivered" | ERP delivery note done → push status |
| Cancelled before invoice | nothing posted; after invoice → credit note + stock return |

## Where it touches the project

| Area | File | Change |
|---|---|---|
| Port | `commerce-channel.port.ts` | new |
| Adapter | `packages/integrations/salla/**` | new |
| Domain | `packages/core/src/channel-sales/` (new): `channel-order-import.service.ts`, `stock-sync.service.ts`, `channel-item-link.service.ts` | new; calls `SalesInvoiceService`, `PaymentService`, credit-note flow |
| Inventory | `packages/core/src/inventory/stock-movement.service.ts` | write outbox `stock.changed` (item, warehouse) in the same transaction |
| Sales | `packages/core/src/sales/sales-invoice.service.ts` | accept `source: CHANNEL` + external reference; ZATCA type rule per decision |
| Schema | `channel_item_links`, `channel_orders` (raw order snapshot + state machine), new mapping keys `SALES_CHANNEL_CLEARING`, `SHIPPING_REVENUE` | migration |
| API | `apps/api/src/addons/salla/salla-oauth.controller.ts` (Custom Mode callback for private apps) | new |
| Web | Marketplace wizard (store, warehouse, customer mode), "Channel orders" list with errors and retry, SKU matching screen | new |
