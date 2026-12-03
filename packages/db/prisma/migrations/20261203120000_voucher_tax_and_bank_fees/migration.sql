-- Bank transfer fees on supplier payment vouchers, and VAT per cash expense line.
-- Expand-only: every new column has a default, so older API instances keep inserting.
-- Rollback: drop the constraints, the foreign key, the index and the six columns.

ALTER TABLE "payments" ADD COLUMN "bank_fee" DECIMAL(19,4) NOT NULL DEFAULT 0;
ALTER TABLE "payments" ADD COLUMN "bank_fee_tax" DECIMAL(19,4) NOT NULL DEFAULT 0;
ALTER TABLE "payments" ADD CONSTRAINT "payments_bank_fee_check"
  CHECK ("bank_fee" >= 0 AND "bank_fee_tax" >= 0 AND "bank_fee_tax" <= "bank_fee");

-- "amount" stays the value debited to the expense account (net of VAT). The header amount is the cash paid.
ALTER TABLE "cash_expense_lines" ADD COLUMN "tax_mode" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "cash_expense_lines" ADD COLUMN "tax_code_id" TEXT;
ALTER TABLE "cash_expense_lines" ADD COLUMN "tax_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "cash_expense_lines" ADD COLUMN "tax_amount" DECIMAL(19,4) NOT NULL DEFAULT 0;

CREATE INDEX "cash_expense_lines_tax_code_id_idx" ON "cash_expense_lines"("tax_code_id");
ALTER TABLE "cash_expense_lines" ADD CONSTRAINT "cash_expense_lines_tax_code_id_fkey"
  FOREIGN KEY ("tax_code_id") REFERENCES "tax_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_expense_lines" ADD CONSTRAINT "cash_expense_lines_tax_check" CHECK (
  "tax_mode" IN ('NONE', 'INCLUSIVE', 'EXCLUSIVE') AND "tax_rate" >= 0 AND "tax_amount" >= 0
  AND ("tax_mode" <> 'NONE' OR ("tax_code_id" IS NULL AND "tax_amount" = 0))
  AND ("tax_mode" = 'NONE' OR "tax_code_id" IS NOT NULL)
);

-- One more meaning an account can be mapped to.
ALTER TABLE "account_mappings" DROP CONSTRAINT "account_mappings_key_check";
ALTER TABLE "account_mappings" ADD CONSTRAINT "account_mappings_key_check" CHECK ("key" IN (
  'INVENTORY', 'GRNI', 'PROJECT_ISSUE_EXPENSE', 'COUNT_LOSS', 'COUNT_GAIN',
  'ACCOUNTS_PAYABLE', 'VAT_INPUT', 'PURCHASE_PRICE_VARIANCE', 'BANK_FEES_EXPENSE',
  'ACCOUNTS_RECEIVABLE', 'SALES_REVENUE', 'VAT_OUTPUT', 'COST_OF_GOODS_SOLD',
  'SALARY_EXPENSE', 'GOSI_EMPLOYER_EXPENSE', 'GOSI_PAYABLE', 'NET_PAY_PAYABLE',
  'SALARY_ADVANCES_RECEIVABLE', 'EOSB_EXPENSE', 'EOSB_PAYABLE',
  'EMPLOYEE_ADVANCES_PARENT', 'EMPLOYEE_SALARY_PAYABLE_PARENT', 'EMPLOYEE_EOSB_PARENT',
  'CUSTOMER_LEDGER_PARENT', 'SUPPLIER_LEDGER_PARENT', 'CASH_ACCOUNTS_PARENT', 'BANK_ACCOUNTS_PARENT',
  'FIXED_ASSET_DISPOSAL_LOSS', 'OPENING_BALANCE_EQUITY'
));
