# POS competitor review

Researched 2026-12-08 from public pages and search summaries. Vendor claims are not independently verified; plan tiers and
prices change, so none are quoted. `?` = not confirmed by a source we read (not the same as "no").

## Sources

- Foodics: [features listing](https://www.g2.com/products/foodics/features), [bundle page](https://www.foodics.com/uae-flexi-bundle-26-lp)
- Rewaa: [Capterra](https://www.capterra.com/p/10037838/Rewaa/)
- Daftra: [POS](https://www.daftra.com/en/pos/), [loyalty](https://www.daftra.com/en/loyalty-points/), [desktop POS](https://www.daftra.com/en/pos-desktop-application)
- Qoyod: [POS](https://www.qoyod.com/en/point-of-sale/), [payments](https://www.qoyod.com/en/point-of-sale/flexible-payment-options/)
- Odoo: [POS docs](https://www.odoo.com/documentation/19.0/applications/sales/point_of_sale.html), [pricing features](https://www.odoo.com/documentation/19.0/applications/sales/point_of_sale/extra/pricing.html)
- Loyverse: [features](https://loyverse.com/features)
- Square for Retail: [capabilities](https://squareup.com/us/en/retail/capabilities)
- Lightspeed Retail: [features](https://www.lightspeedhq.com/pos/retail/features/)

## Matrix

| Feature | Foodics | Rewaa | Daftra | Qoyod | Odoo | Loyverse | Square | Lightspeed | Us (target) |
|---|---|---|---|---|---|---|---|---|---|
| Restaurant tables / KDS | yes | ? | yes | separate product | yes | yes | separate | separate | later phase |
| Offline selling | ? | claimed | yes | claimed | yes | ? | yes | ? | no (decision A) |
| Shifts / cash drawer control | yes | ? | yes | yes | yes | paid add-on | yes | yes | POS-2, POS-8 |
| Hold / open orders | yes | ? | ? | yes | yes | yes | ? | yes (layaway) | POS-3, POS-18 |
| Split payments | yes | ? | ? | yes | yes | yes | yes | yes | POS-4 |
| Promotions | yes | yes | yes | ? | yes | discounts | yes | yes | POS-15 |
| Loyalty points | yes | yes | yes | ? | yes | yes | add-on | add-on | POS-16 |
| Gift card / store credit | ? | ? | ? | wallet payments | yes | ? | yes | yes | POS-17 |
| Customer display | ? | ? | ? | ? | ? | yes (free app) | yes | ? | POS-19 |
| Customer lookup at till | yes | yes | yes | yes | yes | yes (phone) | yes | yes | POS-20 |
| Multi-branch stock | yes | yes | yes | yes | yes | yes | higher tier | yes | POS-22 |
| Accounting inside the same system | no / integration | partial | yes | yes | yes | no | no | no | **yes, same ledger** |
| ZATCA simplified invoice | yes | yes | yes | yes | localisation | no | no | no | yes (compliance pack) |

## Gaps we must close (table stakes)

Shifts with cash control, hold/recall, split tender, returns, receipts with QR, promotions, loyalty, customer lookup,
branch stock visibility, shift/cashier reports.

## Where we beat them

1. **One ledger.** Every sale, return, refund, float and variance is a balanced journal entry in the same database — no sync
   job between a POS and an accounting product.
2. **Server-recomputed totals.** The till never decides money; a stale cached price is rejected, not silently booked.
3. **On-premise on the shop LAN.** Selling continues through an internet outage without browser-held signing keys.
4. **Blind close + audited manager approval** on every exception (discount, price override, receipt-less return).
5. **Arabic-first RTL** receipts and screens, keyboard-only and touch modes on the same screen.
6. **Branch stock lookup and transfer request from the till** with no higher tier.
7. **One-time purchase** — none of the above sits behind a monthly tier.

## Honest weak spots

No offline selling for cloud-hosted customers (Daftra, Odoo and Square have it), no restaurant features yet, no
e-commerce connectors (Rewaa: Salla/Zid), card integration limited to NearPay plus manual terminals.
