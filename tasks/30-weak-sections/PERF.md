# Report performance (WEAK-10)

Fixture: `scripts/perf/seed.sql` into a throwaway `perf` database — 3 years, 1,000,000 journal lines,
200,000 invoice lines, 50,000 invoices, 2,500 credit notes, 35,000 receipts. Timings: `scripts/perf/measure.mjs`
(3 runs each, budget 3 s, on a developer laptop).

| Report | Before | After |
|---|---|---|
| Aged receivables | 14–30 s | 1.7–2.0 s |
| Trial balance (all time / one year) | 0.7–1.7 s | 0.5–0.7 s |
| General ledger, balance sheet, income statement | under 0.9 s | under 0.7 s |

Cause: notes raised against an invoice were found through `(company_id, document_type)`, so every invoice walked
every credit note. Fix: index on `original_invoice_id` (sales and supplier), and the ageing report no longer
fetches fully settled invoices.

EXPLAIN after: `Index Scan using sales_invoices_original_invoice_id_idx ... Index Cond: (original_invoice_id = si.id)`,
query execution 1.8 s before the settled-row filter.

Not measured: a VAT return report — the product has none yet.
