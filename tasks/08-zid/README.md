# 08 — Zid (online store channel, second adapter)

Add-on key: `zid` · Capability: `CommerceChannelPort` · Entitlement: `addon.ecommerce`

Same customer value and the same two decisions as `07-salla` (tax invoice owner; app per customer vs public app).
Everything in `packages/core/src/channel-sales` is reused; this folder only covers what differs.

## Differences the adapter hides (docs.zid.sa, read 2026-12-08)

| Topic | Zid |
|---|---|
| OAuth | authorize `https://oauth.zid.sa/oauth/authorize`, token `https://oauth.zid.sa/oauth/token` (form-encoded), code valid 10 min, no PKCE, `state` required. https://docs.zid.sa/authorization.md |
| Tokens | Response gives **two** tokens: `authorization` (JWT → `Authorization: Bearer`) and `access_token` (→ `X-Manager-Token`). Both needed on almost every call. New tokens ≈ 3 years (older 1 year); refresh token 1 year and **rotating** — refresh on a schedule (~every 10 months), not on 401. |
| Headers | `Accept-Language: en` (otherwise errors come in Arabic — branch on `message.code`), some endpoints also need `Store-Id`, location stock needs `Role: Manager`. |
| Base URL | `https://api.zid.sa/v1` |
| Webhooks | Created **by API** `POST /v1/managers/webhooks` with `event, target_url, original_id, conditions, username, password`. Verification is **HTTP Basic** (username/password you set) — no HMAC documented. Events: `order.create, order.status.update, order.payment_status.update, product.create/update/publish/delete, customer.create/update, app.market.application.install/uninstall`. No explicit cancel event: cancellation = `order.status.update` with `cancelled`. https://docs.zid.sa/webhooks.md |
| Stock | Multi-location: `PATCH /v1/products/{id}/stocks/` (array of `{location, available_quantity, is_infinite}`) or `POST /v1/locations/{location_id}/stock-update/`. https://docs.zid.sa/bulk-update-product-stocks.md |
| Refunds | Reverse orders (create, calculate totals, refund, credit notes list). |
| Rate limit | **60 req/min per app per store**, leaky bucket, 429 with `Retry-After`. https://docs.zid.sa/rate-limiting-644369m0.md |
| Testing | Development store required; demo stores are read-only (non-GET → 403). Zid Bridge (https://bridge.zid.dev) issues tokens for development/private apps without code. |
| Merchant prerequisite | Some installs show "This app needs the Direct Integration (APIs) add-on" — the merchant may need to buy Zid's API add-on (**verify** in ZID-1). |
| Publishing | Partner onboarding (CR, VAT, bank, signed agreement), AR/EN listing, scope justifications, OAuth must start immediately on Activate, paid apps must handle subscription webhooks. https://docs.zid.sa/submit-app-for-review.md |

## Design consequences

- Multi-location stock maps naturally to ERP warehouses: connection config maps **Zid location → ERP warehouse**.
- 60 req/min is tight: stock pushes must be batched per product (bulk stocks endpoint) and the nightly resync spread
  over time.
- Webhook security is only Basic auth → per-connection URL token + Basic credentials + always re-read the order by id.

## Where it touches the project

`packages/integrations/zid/**`, `apps/api/src/addons/zid/zid-oauth.controller.ts`, location→warehouse mapping in the
connect wizard. No change to `packages/core/src/channel-sales` (if one is needed, the port is wrong).
