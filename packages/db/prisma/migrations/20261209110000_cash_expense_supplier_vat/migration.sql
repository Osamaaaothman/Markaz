-- Who the input VAT on a cash expense line was paid to (WEAK-12). Nullable: lines posted earlier have none.
ALTER TABLE "cash_expense_lines"
  ADD COLUMN "supplier_name" TEXT,
  ADD COLUMN "supplier_vat_number" TEXT,
  ADD COLUMN "supplier_invoice_number" TEXT,
  ADD COLUMN "supplier_invoice_date" DATE;

-- The supplier's tax invoice can be attached to the voucher.
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_owner_type_check";
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_owner_type_check"
  CHECK ("owner_type" IN ('SALES_INVOICE', 'SUPPLIER_INVOICE', 'PAYMENT', 'JOURNAL_ENTRY', 'PURCHASE_ORDER', 'PARTY', 'ITEM', 'COMPANY', 'CASH_EXPENSE'));
