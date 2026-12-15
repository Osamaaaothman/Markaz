-- Invoices sent by email, with what the provider said (WEAK-15).
CREATE TABLE "sales_invoice_email_attempts" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "sales_invoice_id" TEXT NOT NULL,
  "request_key" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "provider" TEXT,
  "provider_id" TEXT,
  "error_code" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checked_at" TIMESTAMPTZ(3),
  "created_by" TEXT NOT NULL,
  CONSTRAINT "sales_invoice_email_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_invoice_email_attempts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies" ("id") ON DELETE RESTRICT,
  CONSTRAINT "sales_invoice_email_attempts_sales_invoice_id_fkey" FOREIGN KEY ("sales_invoice_id") REFERENCES "sales_invoices" ("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "sales_invoice_email_attempts_company_id_request_key_key" ON "sales_invoice_email_attempts" ("company_id", "request_key");
CREATE INDEX "sales_invoice_email_attempts_company_id_sales_invoice_id_idx" ON "sales_invoice_email_attempts" ("company_id", "sales_invoice_id");
GRANT SELECT, INSERT, UPDATE ON "sales_invoice_email_attempts" TO erp_app;
