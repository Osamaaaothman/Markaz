# 10 — OTO shipping (multi-carrier) add-on

Add-on key: `oto` · Capability: `ShippingCarrierPort` · Entitlement: `addon.shipping`

## What the customer gets

From a **goods delivery note** (already in the ERP: `packages/core/src/sales/goods-delivery-note.service.ts`):
"Ship with OTO" → compare carrier prices → book → print the airway bill (AWB) label → tracking status on the delivery
note → the customer can get the tracking link (by WhatsApp with add-on 05). Works with many Saudi carriers through
one integration (OTO says 460+ carriers).

## Verified facts (2026-12-08)

- Production `https://api.tryoto.com`, sandbox **`https://staging-api.tryoto.com`**.
- Auth: a refresh token from the OTO dashboard (Settings → API Integrations → Connect) is exchanged at
  `POST /rest/v2/refreshToken` for an access token (refresh roughly hourly, not per request).
- Core flow: `POST /rest/v2/createOrder` → optional `POST /rest/v2/checkOTODeliveryFee` (rates) →
  `POST /rest/v2/createShipment` (books carrier, creates AWB) → `POST /rest/v2/webhook` (register once).
- 76 endpoints in 20 groups, Postman collection, webhook events, error codes.
  https://docs.tryoto.com/developers/overview.md
- Not verified: exact request/response schemas, label (PDF/ZPL) endpoint, tracking endpoint, webhook signature,
  which endpoints need which OTO plan. Aramex and SMSA developer sites could not be read (HTTP 403 / TLS error), so
  OTO (aggregator) is the only shipping adapter planned.

## Accounting

Shipping cost charged by OTO is a supplier cost: v1 records the quoted cost on the delivery note and creates **no
posting**; the OTO monthly invoice is entered as a supplier invoice to `SHIPPING_EXPENSE`. Automatic accrual per
shipment is a later decision for the accountant.

## Where it touches the project

`packages/integrations/oto/**`; `ShippingCarrierPort` in the contract package; `goods_delivery_notes` gets
`shipment_*` columns (carrier, AWB, tracking url, status, cost quote) or a `shipments` table (preferred: one note can
need several parcels); delivery-note page gets a "Ship" panel; labels printed through the print agent
(`apps/print-agent`) or downloaded as PDF; party addresses need city/district (ties to 03/04 address add-ons).
