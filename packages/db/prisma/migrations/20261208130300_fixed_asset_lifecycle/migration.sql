-- FA-10..FA-16: sale with a tax invoice, depreciation methods, changes of estimate, impairment, pause, split.
ALTER TABLE "fixed_assets"
  ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  -- A change restarts the schedule from here: what had been taken by basis_as_of_date, spread over what is left.
  ADD COLUMN "basis_accumulated" DECIMAL(19,4),
  ADD COLUMN "basis_as_of_date" DATE,
  ADD COLUMN "end_date_override" DATE,
  ADD COLUMN "paused_from" DATE,
  ADD COLUMN "register_from" DATE,
  ADD COLUMN "declining_rate_percent" DECIMAL(7,4),
  ADD COLUMN "switch_to_straight_line" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "expected_units" DECIMAL(19,4);

DO $$
DECLARE name text;
BEGIN
  -- The first migration limited the method to straight line under whatever name it was given.
  FOR name IN SELECT conname FROM pg_constraint WHERE conrelid = 'fixed_assets'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%depreciation_method%' LOOP
    EXECUTE format('ALTER TABLE "fixed_assets" DROP CONSTRAINT %I', name);
  END LOOP;
END $$;
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_method_check"
  CHECK ("depreciation_method" IN ('STRAIGHT_LINE', 'DECLINING_BALANCE', 'UNITS_OF_PRODUCTION'));
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_quantity_check" CHECK ("quantity" >= 1);
ALTER TABLE "fixed_assets" DROP CONSTRAINT "fixed_assets_source_check";
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_source_check"
  CHECK ("source_type" IN ('MANUAL', 'OPENING', 'SUPPLIER_INVOICE', 'SPLIT'));

-- Insert-only history of everything that changes an asset's money after capitalisation.
CREATE TABLE "fixed_asset_events" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "asset_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "effective_date" DATE NOT NULL,
  "cost_delta" DECIMAL(19,4) NOT NULL DEFAULT 0,
  "accumulated_delta" DECIMAL(19,4) NOT NULL DEFAULT 0,
  "journal_entry_id" TEXT,
  "note" TEXT,
  "actor_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fixed_asset_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fixed_asset_events_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fixed_asset_events_type_check" CHECK ("event_type" IN ('ADDITION', 'ESTIMATE', 'IMPAIRMENT', 'PAUSE', 'RESUME', 'SPLIT_OUT', 'SPLIT_IN'))
);
CREATE INDEX "fixed_asset_events_company_id_asset_id_idx" ON "fixed_asset_events"("company_id", "asset_id");

CREATE TABLE "fixed_asset_usage" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "asset_id" TEXT NOT NULL,
  "usage_date" DATE NOT NULL,
  "units" DECIMAL(19,4) NOT NULL,
  "actor_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fixed_asset_usage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fixed_asset_usage_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fixed_asset_usage_units_check" CHECK ("units" > 0)
);
CREATE UNIQUE INDEX "fixed_asset_usage_asset_id_usage_date_key" ON "fixed_asset_usage"("asset_id", "usage_date");

-- A sale is a disposal; voiding its invoice reverses it, which frees the asset for another disposal.
ALTER TABLE "fixed_asset_disposals"
  ADD COLUMN "proceeds" DECIMAL(19,4) NOT NULL DEFAULT 0,
  ADD COLUMN "sales_invoice_id" TEXT,
  ADD COLUMN "previous_status" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "previous_depreciated_through" DATE,
  ADD COLUMN "reversal_journal_entry_id" TEXT,
  ADD COLUMN "reversed_at" TIMESTAMP(3);
DROP INDEX "fixed_asset_disposals_asset_id_key";
CREATE UNIQUE INDEX "fixed_asset_disposals_one_live_per_asset" ON "fixed_asset_disposals"("asset_id") WHERE "reversed_at" IS NULL;
CREATE UNIQUE INDEX "fixed_asset_disposals_sales_invoice_id_key" ON "fixed_asset_disposals"("sales_invoice_id");
ALTER TABLE "fixed_asset_disposals" DROP CONSTRAINT "fixed_asset_disposals_type_check";
ALTER TABLE "fixed_asset_disposals" ADD CONSTRAINT "fixed_asset_disposals_type_check"
  CHECK ("disposal_type" IN ('SCRAP', 'LOSS', 'WRITE_OFF', 'SALE'));

GRANT SELECT, INSERT ON "fixed_asset_events" TO erp_app;
GRANT SELECT, INSERT, UPDATE ON "fixed_asset_usage" TO erp_app;
GRANT UPDATE ON "fixed_asset_disposals" TO erp_app;

ALTER TABLE "account_mappings" DROP CONSTRAINT "account_mappings_key_check";
ALTER TABLE "account_mappings" ADD CONSTRAINT "account_mappings_key_check" CHECK ("key" IN (
  'INVENTORY', 'GRNI', 'PROJECT_ISSUE_EXPENSE', 'COUNT_LOSS', 'COUNT_GAIN',
  'ACCOUNTS_PAYABLE', 'VAT_INPUT', 'PURCHASE_PRICE_VARIANCE', 'BANK_FEES_EXPENSE',
  'ACCOUNTS_RECEIVABLE', 'SALES_REVENUE', 'VAT_OUTPUT', 'COST_OF_GOODS_SOLD',
  'SALARY_EXPENSE', 'GOSI_EMPLOYER_EXPENSE', 'GOSI_PAYABLE', 'NET_PAY_PAYABLE',
  'SALARY_ADVANCES_RECEIVABLE', 'EOSB_EXPENSE', 'EOSB_PAYABLE',
  'EMPLOYEE_ADVANCES_PARENT', 'EMPLOYEE_SALARY_PAYABLE_PARENT', 'EMPLOYEE_EOSB_PARENT',
  'CUSTOMER_LEDGER_PARENT', 'SUPPLIER_LEDGER_PARENT', 'CASH_ACCOUNTS_PARENT', 'BANK_ACCOUNTS_PARENT',
  'FIXED_ASSET_DISPOSAL_LOSS', 'FIXED_ASSET_DISPOSAL_GAIN', 'OPENING_BALANCE_EQUITY',
  'FIXED_ASSET_IMPAIRMENT_LOSS', 'FIXED_ASSET_SALE_CLEARING'
));
