# ADR-0006: Point of Sale

## Status
Accepted — 2026-12-08. POS is Tier 2; Osama's request to build it is the approval.

## Context
Retail customers need a fast cashier screen with cash control. The product already has sales invoicing, stock, payments,
the ledger and the ZATCA compliance pack.

## Decision

1. **No second sales engine.** A POS sale is one database transaction containing: `SalesInvoiceService.createInvoice`,
   one `PaymentService.create` receipt per tender, and the `pos_sales` row. The two services accept the caller's
   transaction. Returns are linked credit notes plus a refund voucher, the same way.
2. **Online-only (v1).** The server prices, numbers and signs. The till holds no key and decides no amount: it asks the
   server for a quote and sends back the total it showed; a mismatch is rejected.
3. **EGS units.** ZATCA's Detailed Technical Guideline v2, §3.5.1 and §3.5.4: when a server stamps the invoices, the
   terminals need no CSID of their own; one CSID per unique document sequence. A register therefore has an *optional*
   `egs_unit_id` (several branches/sequences, or edge signing later). Verify against the current guideline at go-live.
4. **Drawer accounting.** Each register has a drawer cash account, a safe (float) account and a card clearing account.
   Open: Dr drawer / Cr safe. Cash in/out: the same pair. Close: variance to `POS_CASH_OVER_SHORT` (`// REVIEW:`), then
   Dr safe / Cr drawer for the counted cash, so the drawer account is zero between sessions. Card differences are
   recorded, not posted (they belong to settlement reconciliation).
5. **Rounding.** The ledger keeps 4 decimals. The till collects the total rounded to 2; the sub-halala difference
   surfaces in the cash variance at close (`// REVIEW:`). Nothing is rounded silently to make an entry balance.
6. **Discounts** reduce the unit price on the invoice line; list price, discount and promotion are kept in `pos_sales`.
7. **Pricing** goes through `PosPriceProvider`. Today it reads `item_sales_profiles`; price lists plug in there.
8. **Barcodes, retail price, tax code and category** live in `item_sales_profiles` / `item_barcodes`, not on `items`.
9. The invoice-to-session link is `pos_sales`, not a column on the immutable `sales_invoices`.

## Alternatives considered
- A POS-owned sales table posting its own entries: rejected (breaks the one-ledger-path invariant, duplicates VAT).
- Browser-side signing for offline: rejected (private key in the browser; no secp256k1 in WebCrypto).
- Edge signing in the print agent: deferred (POS-14); `egs_unit_id` per register keeps the door open.

## Consequences
Easier: one report path, one VAT path, atomic sales. Harder: cloud customers cannot sell without internet; every sale
locks the walk-in customer row, so tills of one company serialise for the length of one transaction.
