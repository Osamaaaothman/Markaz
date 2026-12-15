CREATE TABLE "payment_links" (
 "id" TEXT PRIMARY KEY,
 "company_id" TEXT NOT NULL,
 "connection_id" TEXT NOT NULL,
 "sales_invoice_id" TEXT NOT NULL,
 "party_id" TEXT NOT NULL,
 "created_by" TEXT NOT NULL,
 "amount" DECIMAL(19,4) NOT NULL CHECK ("amount" >= 1 AND "amount" = round("amount",2)),
 "currency" TEXT NOT NULL CHECK ("currency"='SAR'),
 "environment" TEXT NOT NULL CHECK ("environment"='SANDBOX'),
 "status" TEXT NOT NULL CHECK ("status" IN ('CREATING','OPEN','CANCELLED','EXPIRED','PAID','NEEDS_REVIEW','FAILED','LATE_PAYMENT')),
 "external_id" TEXT,
 "paid_payment_id" TEXT,
 "url" TEXT,
 "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "checked_at" TIMESTAMPTZ,
 "expires_at" TIMESTAMPTZ NOT NULL,
 FOREIGN KEY ("company_id","connection_id") REFERENCES "integration_connections"("company_id","id") ON DELETE RESTRICT,
 FOREIGN KEY ("sales_invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT,
 UNIQUE ("connection_id","external_id"),
 UNIQUE ("connection_id","paid_payment_id")
);
CREATE UNIQUE INDEX payment_links_active ON payment_links(company_id,sales_invoice_id,environment) WHERE status IN ('CREATING','OPEN','NEEDS_REVIEW','PAID');
CREATE INDEX payment_links_poll ON payment_links(company_id,connection_id,status,checked_at);
REVOKE ALL ON payment_links FROM erp_app;
GRANT SELECT, INSERT ON payment_links TO erp_app;
GRANT UPDATE (status, external_id, paid_payment_id, url, checked_at) ON payment_links TO erp_app;
