-- Only reversal metadata is mutable on the posted disposal document.
REVOKE UPDATE ON "fixed_asset_disposals" FROM erp_app;
GRANT UPDATE ("reversed_at", "reversal_journal_entry_id") ON "fixed_asset_disposals" TO erp_app;

ALTER TABLE "fixed_asset_disposals"
  ADD CONSTRAINT "fixed_asset_disposals_sale_link_check" CHECK (
    ("disposal_type" = 'SALE' AND "sales_invoice_id" IS NOT NULL AND "proceeds" > 0)
    OR ("disposal_type" <> 'SALE' AND "sales_invoice_id" IS NULL AND "proceeds" = 0)
  ),
  ADD CONSTRAINT "fixed_asset_disposals_reversal_pair_check" CHECK (
    ("reversed_at" IS NULL AND "reversal_journal_entry_id" IS NULL)
    OR ("reversed_at" IS NOT NULL AND "reversal_journal_entry_id" IS NOT NULL AND "disposal_type" = 'SALE')
  ),
  ADD CONSTRAINT "fixed_asset_disposals_sales_invoice_id_fkey"
    FOREIGN KEY ("sales_invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fixed_asset_disposals_reversal_journal_entry_id_fkey"
    FOREIGN KEY ("reversal_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
