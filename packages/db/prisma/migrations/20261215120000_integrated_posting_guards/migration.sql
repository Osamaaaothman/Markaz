-- Prevent recording the same financial change twice when a client retries a request.
CREATE UNIQUE INDEX "fixed_asset_events_company_journal_key"
  ON "fixed_asset_events" ("company_id", "journal_entry_id");

-- Voucher reversals must check POS ownership even when the general payments UI is used.
CREATE INDEX "pos_sale_payments_company_payment_idx"
  ON "pos_sale_payments" ("company_id", "payment_id");

-- Posted amounts, accounts and sale links stay immutable. Only the reversal can be attached.
REVOKE UPDATE ON "fixed_asset_disposals" FROM erp_app;
GRANT UPDATE ("reversed_at", "reversal_journal_entry_id") ON "fixed_asset_disposals" TO erp_app;
