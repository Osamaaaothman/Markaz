-- Existing vouchers retain their recorded VAT. Do not infer a historical tax code.
ALTER TABLE "payments"
  ADD COLUMN "bank_fee_tax_code_id" TEXT,
  ADD COLUMN "bank_fee_tax_rate" DECIMAL(7,4),
  ADD CONSTRAINT "payments_bank_fee_tax_code_id_fkey"
    FOREIGN KEY ("bank_fee_tax_code_id") REFERENCES "tax_codes"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "payments_bank_fee_tax_snapshot_check" CHECK (
    ("bank_fee_tax_code_id" IS NULL AND "bank_fee_tax_rate" IS NULL)
    OR ("bank_fee_tax_code_id" IS NOT NULL AND "bank_fee_tax_rate" IS NOT NULL
      AND "bank_fee_tax_rate" BETWEEN 0 AND 100 AND "bank_fee" > 0
      AND direction = 'PAYMENT' AND method = 'BANK_TRANSFER')
  );
