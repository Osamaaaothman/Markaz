-- Point of Sale (ADR-0006). Expand-only: new tables and permissions, nothing existing changes.
-- Rollback: drop the pos_* and item_sales_profiles / item_barcodes tables and the pos permissions.

CREATE TABLE "item_sales_profiles" (
  "item_id" TEXT PRIMARY KEY REFERENCES "items"("id") ON DELETE CASCADE,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "price" DECIMAL(19,4) NOT NULL CHECK ("price" >= 0),
  "price_includes_tax" BOOLEAN NOT NULL DEFAULT TRUE,
  "tax_code_id" TEXT NOT NULL REFERENCES "tax_codes"("id") ON DELETE RESTRICT,
  "category" TEXT,
  "is_favourite" BOOLEAN NOT NULL DEFAULT FALSE,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "item_sales_profiles_company_updated_idx" ON "item_sales_profiles"("company_id", "updated_at");

CREATE TABLE "item_barcodes" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "item_id" TEXT NOT NULL REFERENCES "items"("id") ON DELETE CASCADE,
  "barcode" TEXT NOT NULL CHECK (length(btrim("barcode")) > 0)
);
CREATE UNIQUE INDEX "item_barcodes_company_barcode_key" ON "item_barcodes"("company_id", "barcode");
CREATE INDEX "item_barcodes_item_idx" ON "item_barcodes"("item_id");

CREATE TABLE "pos_settings" (
  "company_id" TEXT PRIMARY KEY REFERENCES "companies"("id") ON DELETE RESTRICT,
  "barcode_rules" JSONB NOT NULL DEFAULT '[]',
  "loyalty_points_per_unit" DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK ("loyalty_points_per_unit" >= 0),
  "summary_emails" TEXT[] NOT NULL DEFAULT '{}',
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" TEXT
);

CREATE TABLE "pos_registers" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_ar" TEXT,
  "warehouse_id" TEXT NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  "drawer_account_id" TEXT NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
  "safe_account_id" TEXT NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
  "card_account_id" TEXT REFERENCES "accounts"("id") ON DELETE RESTRICT,
  "walk_in_customer_id" TEXT NOT NULL REFERENCES "parties"("id") ON DELETE RESTRICT,
  "egs_unit_id" TEXT REFERENCES "egs_units"("id") ON DELETE RESTRICT,
  "max_discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0 CHECK ("max_discount_percent" BETWEEN 0 AND 100),
  "variance_note_threshold" DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK ("variance_note_threshold" >= 0),
  "blind_close" BOOLEAN NOT NULL DEFAULT TRUE,
  "receipt_width" INTEGER NOT NULL DEFAULT 80 CHECK ("receipt_width" IN (58, 80)),
  "receipt_header" TEXT,
  "receipt_footer" TEXT,
  "cashier_ids" TEXT[] NOT NULL DEFAULT '{}',
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("drawer_account_id" <> "safe_account_id")
);
CREATE UNIQUE INDEX "pos_registers_company_code_key" ON "pos_registers"("company_id", "code");
-- A drawer account belongs to one register, or the close of one till would sweep another's cash.
CREATE UNIQUE INDEX "pos_registers_drawer_key" ON "pos_registers"("drawer_account_id");

CREATE TABLE "pos_sessions" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "register_id" TEXT NOT NULL REFERENCES "pos_registers"("id") ON DELETE RESTRICT,
  "number" TEXT NOT NULL,
  "cashier_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'CLOSED')),
  "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "opening_float" DECIMAL(19,4) NOT NULL CHECK ("opening_float" >= 0),
  "closed_at" TIMESTAMP(3),
  "closed_by" TEXT,
  "expected_cash" DECIMAL(19,4),
  "counted_cash" DECIMAL(19,4),
  "expected_card" DECIMAL(19,4),
  "counted_card" DECIMAL(19,4),
  "close_note" TEXT,
  "z_report" JSONB
);
CREATE UNIQUE INDEX "pos_sessions_company_number_key" ON "pos_sessions"("company_id", "number");
CREATE UNIQUE INDEX "pos_sessions_one_open_per_register" ON "pos_sessions"("register_id") WHERE "status" = 'OPEN';
CREATE INDEX "pos_sessions_company_opened_idx" ON "pos_sessions"("company_id", "opened_at");

CREATE FUNCTION pos_sessions_closed_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'A closed POS session cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_sessions_closed_immutable BEFORE UPDATE ON "pos_sessions"
  FOR EACH ROW EXECUTE FUNCTION pos_sessions_closed_immutable();

CREATE TABLE "pos_session_movements" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "session_id" TEXT NOT NULL REFERENCES "pos_sessions"("id") ON DELETE RESTRICT,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('CASH_IN', 'CASH_OUT', 'DRAWER_OPEN')),
  "amount" DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK ("amount" >= 0),
  "reason" TEXT NOT NULL CHECK (length(btrim("reason")) > 0),
  "journal_entry_id" TEXT REFERENCES "journal_entries"("id") ON DELETE RESTRICT,
  "actor_id" TEXT NOT NULL,
  "approver_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "pos_session_movements_session_idx" ON "pos_session_movements"("session_id");

CREATE TABLE "pos_sales" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "session_id" TEXT NOT NULL REFERENCES "pos_sessions"("id") ON DELETE RESTRICT,
  "client_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('SALE', 'RETURN')),
  "sales_invoice_id" TEXT NOT NULL REFERENCES "sales_invoices"("id") ON DELETE RESTRICT,
  "customer_id" TEXT NOT NULL REFERENCES "parties"("id") ON DELETE RESTRICT,
  "total_gross" DECIMAL(19,4) NOT NULL,
  "total_tax" DECIMAL(19,4) NOT NULL,
  "payable" DECIMAL(19,4) NOT NULL,
  "tendered_cash" DECIMAL(19,4) NOT NULL DEFAULT 0,
  "change_due" DECIMAL(19,4) NOT NULL DEFAULT 0,
  "discount_total" DECIMAL(19,4) NOT NULL DEFAULT 0,
  "discounts" JSONB NOT NULL DEFAULT '[]',
  "approver_id" TEXT,
  "cashier_id" TEXT NOT NULL,
  "receipt_token" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "pos_sales_company_client_key" ON "pos_sales"("company_id", "client_key");
CREATE UNIQUE INDEX "pos_sales_invoice_key" ON "pos_sales"("sales_invoice_id");
CREATE UNIQUE INDEX "pos_sales_receipt_token_key" ON "pos_sales"("receipt_token");
CREATE INDEX "pos_sales_session_idx" ON "pos_sales"("session_id");

CREATE TABLE "pos_sale_payments" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "pos_sale_id" TEXT NOT NULL REFERENCES "pos_sales"("id") ON DELETE RESTRICT,
  "method" TEXT NOT NULL CHECK ("method" IN ('CASH', 'CARD')),
  "amount" DECIMAL(19,4) NOT NULL CHECK ("amount" > 0),
  "payment_id" TEXT NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT,
  "reference" TEXT,
  "terminal_provider" TEXT,
  "terminal_transaction_id" TEXT
);
CREATE INDEX "pos_sale_payments_sale_idx" ON "pos_sale_payments"("pos_sale_id");

CREATE TABLE "pos_held_carts" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "register_id" TEXT NOT NULL REFERENCES "pos_registers"("id") ON DELETE CASCADE,
  "label" TEXT NOT NULL,
  "cart" JSONB NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "pos_held_carts_company_idx" ON "pos_held_carts"("company_id", "created_at");

CREATE TABLE "pos_user_pins" (
  "user_id" TEXT PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "pin_hash" TEXT NOT NULL,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMP(3)
);

CREATE TABLE "pos_promotions" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "name" TEXT NOT NULL,
  "name_ar" TEXT,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('PERCENT', 'AMOUNT', 'BUY_X_GET_Y', 'BUNDLE_PRICE')),
  "item_id" TEXT REFERENCES "items"("id") ON DELETE CASCADE,
  "category" TEXT,
  "value" DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK ("value" >= 0),
  "buy_quantity" INTEGER NOT NULL DEFAULT 0 CHECK ("buy_quantity" >= 0),
  "free_quantity" INTEGER NOT NULL DEFAULT 0 CHECK ("free_quantity" >= 0),
  "starts_on" DATE,
  "ends_on" DATE,
  "weekdays" INTEGER[] NOT NULL DEFAULT '{}',
  "start_minute" INTEGER,
  "end_minute" INTEGER,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "pos_promotions_company_idx" ON "pos_promotions"("company_id", "is_active");

CREATE TABLE "pos_loyalty_entries" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "customer_id" TEXT NOT NULL REFERENCES "parties"("id") ON DELETE RESTRICT,
  "pos_sale_id" TEXT NOT NULL REFERENCES "pos_sales"("id") ON DELETE RESTRICT,
  "points" DECIMAL(19,4) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "pos_loyalty_entries_customer_idx" ON "pos_loyalty_entries"("company_id", "customer_id");

CREATE TABLE "pos_transfer_requests" (
  "id" TEXT PRIMARY KEY,
  "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "item_id" TEXT NOT NULL REFERENCES "items"("id") ON DELETE RESTRICT,
  "from_warehouse_id" TEXT NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  "to_warehouse_id" TEXT NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  "quantity" DECIMAL(19,4) NOT NULL CHECK ("quantity" > 0),
  "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'DONE', 'CANCELLED')),
  "requested_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("from_warehouse_id" <> "to_warehouse_id")
);
CREATE INDEX "pos_transfer_requests_company_idx" ON "pos_transfer_requests"("company_id", "status");

-- Configuration is editable; money records are insert-only for the runtime role.
GRANT SELECT, INSERT, UPDATE, DELETE ON "item_sales_profiles", "item_barcodes", "pos_held_carts", "pos_user_pins" TO erp_app;
GRANT SELECT, INSERT, UPDATE ON "pos_settings", "pos_registers", "pos_sessions", "pos_promotions", "pos_transfer_requests" TO erp_app;
GRANT SELECT, INSERT ON "pos_session_movements", "pos_sales", "pos_sale_payments", "pos_loyalty_entries" TO erp_app;
REVOKE UPDATE, DELETE ON "pos_session_movements", "pos_sales", "pos_sale_payments", "pos_loyalty_entries" FROM erp_app;
REVOKE DELETE ON "pos_sessions" FROM erp_app;

INSERT INTO "permissions" ("id", "code", "description")
SELECT gen_random_uuid()::text, code, description FROM (VALUES
  ('pos:sell', 'Use the point of sale: open and close own shift and sell'),
  ('pos:return', 'Take returns at the point of sale'),
  ('pos:approve', 'Approve till exceptions: discount above the limit, drawer opening, price override'),
  ('pos:read', 'View POS sessions, X and Z reports and cashier performance'),
  ('pos:manage', 'Set up registers, POS prices, barcodes, promotions and settings')
) AS v(code, description)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" = 'Admin' AND p."code" LIKE 'pos:%'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- Allow the new mapping key. Appends to whatever the constraint already lists, so a key added by an
-- earlier migration from another branch is not dropped.
DO $$
DECLARE definition TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint WHERE conname = 'account_mappings_key_check';
  definition := replace(definition, 'ARRAY[', 'ARRAY[''POS_CASH_OVER_SHORT''::text, ');
  ALTER TABLE "account_mappings" DROP CONSTRAINT "account_mappings_key_check";
  EXECUTE 'ALTER TABLE "account_mappings" ADD CONSTRAINT "account_mappings_key_check" ' || definition;
END $$;
