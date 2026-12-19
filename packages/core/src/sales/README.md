# Sales pricing and inventory integration

See [ADR 0005](../../../../docs/adr/0005-sales-prices-and-provisional-stock-costs.md)
for the agreed pricing, negative-stock and settlement policy, posting entries and rollout rules.

`QuotationService.create` and direct `SalesOrderService.create` validate selling prices.
`SalesInvoiceService.createInvoice` enforces source-order prices server-side and uses the
inventory provisional-cost repository. Returned goods include completed cost corrections.
`SalesInvoiceDetail.stockCostStatus` flags incomplete valuation without changing tax totals.

No tax-signature or environment behavior is implemented here. Compliance errors remain in
the compliance pack and its API/UI adapter.


Sales invoices accept an explicitly supplied `actualDeliveryDate` (calendar date), preserved in detail/audit output; existing invoices are not backfilled. An optional `SalesInvoiceIssueValidator` supplied by application composition runs within the posting transaction before financial/stock/numbering/outbox effects for invoices and notes. Core contains no country validation rules. Rejections leave all posting effects unchanged; existing idempotent invoice/credit-note replays still return their original result.

## Quotation to order to delivery note to invoice

- A sales order can take all or part of an open quotation (`createFromQuotation` with a line
  selection). `quotation_lines.converted_quantity` counts what has been ordered; the quotation stays
  OPEN until every line is fully ordered, then becomes CONVERTED. `sales_orders.quotation_id` links
  each order back to its quotation.
- A delivery note records the warehouse the goods leave (`warehouse_id`). It still moves no stock
  and posts nothing: stock and COGS move only when the invoice posts (docs/01-OPEN-DECISIONS.md E1).
- `POST /v1/sales-invoices` accepts `goodsDeliveryNoteId` on each line, alongside
  `salesOrderLineId`. This can combine partial deliveries from one order. Each posted line
  retains its source, agreed price, tax code and unit snapshot. Stock items use the note's
  warehouse when specified. Single-note invoices also retain the header link for older clients.
  Historical header-only links count once without modifying old invoices.
- The order-filtered delivery note list and note detail return `billingLines` grouped by
  order line. The picker prefills unbilled quantities, permits partial edits and stores the
  selection in drafts. Posted invoice detail returns `lines[].goodsDeliveryNote` with ID and number.
- With invoice read access, `GET /v1/sales-invoices?goodsDeliveryNoteId=...` returns invoices
  linked by their header or lines. The note screen uses it for direct links back to invoices.
- The posting transaction locks order lines, sums duplicate rows and checks both the individual
  note balance and the order line's total delivered minus total invoiced. A direct invoice
  still uses the ordered quantity cap and does not require delivery. Its quantity reduces
  the aggregate delivery cap without attaching it to an arbitrary note. Voiding releases
  both caps. A credit note does not re-open a delivery.
- With 100 ordered and notes for 40 and 30, billing 25 and 10 leaves 15 and 20 on the notes
  and 65 on the order. The 30 undelivered units can still be billed directly.
- Quotation conversion and delivery preserve the agreement's unit, factor and unit code.
  Quantities on commercial documents and their counters are in the agreed unit. The stock
  ledger is in the base unit. A later catalog change does not rewrite the agreement.
- The invoice journal entry prints on its own sheet (`GET /v1/sales-invoices/:id/journal/pdf`,
  needs `journal_entry:read`), never on the customer's copy.

## Voiding an invoice the tax authority rejected

`voidRejectedInvoice` undoes an invoice that never became a valid tax invoice: one reversing entry on
the invoice date, goods back to stock at their original cost, order quantities released, and a row in
`sales_invoice_voids`. The invoice row stays as posted. Receivables, ageing, statements and the
dashboard leave voided invoices out. Core has no country rules: composition passes a guard (for ZATCA,
"status is REJECTED and the invoice is standard"); without a guard nothing is voidable.
Decision and open points: docs/01-OPEN-DECISIONS.md, "Correcting an invoice ZATCA rejected".

### Known Gaps

- Refuses an invoice with payments, credit or debit notes, an inventory shortfall, or a closed period.
- Simplified (B2C) rejected invoices are refused until the procedure is confirmed (D-VOID-2).
- Order-linked lines of the corrected copy keep the order's price and tax code.
- The invoice form no longer asks for the payment method; every invoice sends the default UNCL4461
  code 42 (bank transfer) in the ZATCA XML. REVIEW with the accountant whether cash sales need 10.
