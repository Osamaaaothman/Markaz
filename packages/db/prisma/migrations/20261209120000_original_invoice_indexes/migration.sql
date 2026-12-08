-- "What is still owed" looks up the notes raised against each invoice (WEAK-10); without these indexes that
-- lookup walks every note of the company once per invoice.
CREATE INDEX "sales_invoices_original_invoice_id_idx" ON "sales_invoices" ("original_invoice_id");
CREATE INDEX "supplier_invoices_original_invoice_id_idx" ON "supplier_invoices" ("original_invoice_id");
