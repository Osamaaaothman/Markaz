# Point of sale (core)

Design: `docs/adr/0006-point-of-sale.md`. The POS owns registers, sessions and till rules; it does not own
invoicing, stock, payments or tax — a checkout calls `SalesInvoiceService` and `PaymentService` inside one
transaction.

| File | Holds |
|---|---|
| `sale.service.ts` | quote, checkout, return |
| `session.service.ts` | open, drawer movements, close and its postings |
| `register.service.ts` | registers, item prices/barcodes, offers, settings |
| `pos-pricing.ts` | cart pricing and promotions; `PosPriceProvider` is where price lists plug in |
| `approval.service.ts` | manager PIN with lockout |
| `catalog.service.ts` | till catalogue, stock lookup, held carts, customers |
| `reports.ts` | X/Z report, sessions, cashier performance |

Tests: `DATABASE_URL=<erp_app url> npx jest src/pos` (the integration spec runs a whole shift).

## Known gaps

- Online only; no offline selling or edge signing.
- Prices are held to 4 decimals and paid at 2; the remainder surfaces in the shift difference (`// REVIEW`).
- The public receipt rate limit is per API process.
- No loyalty redemption, gift cards or layaway; returns without a receipt are deliberately not supported (`tasks/40-pos/BLOCKERS.md`).
- Held carts and promotions have no delete screen; promotions are switched off instead.
