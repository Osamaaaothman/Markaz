-- Bank statement import and reconciliation (docs/adr/0006-bank-reconciliation.md). Expand-only.
-- Rollback: drop the five bank_* tables and the two permissions.

-- CreateTable
CREATE TABLE "bank_import_mappings" (
    "account_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_import_mappings_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "bank_statements" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "statement_date" DATE NOT NULL,
    "opening_balance" DECIMAL(19,4),
    "closing_balance" DECIMAL(19,4),
    "imported_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "statement_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "line_date" DATE NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "line_hash" TEXT NOT NULL,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_matches" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "statement_line_id" TEXT,
    "journal_entry_line_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rules" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "contains" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "counter_account_id" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_statements_company_id_account_id_statement_date_idx" ON "bank_statements"("company_id", "account_id", "statement_date");

-- CreateIndex
CREATE INDEX "bank_statement_lines_company_id_account_id_line_date_idx" ON "bank_statement_lines"("company_id", "account_id", "line_date");

-- CreateIndex
CREATE INDEX "bank_statement_lines_statement_id_idx" ON "bank_statement_lines"("statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_account_id_line_hash_key" ON "bank_statement_lines"("account_id", "line_hash");

-- CreateIndex
CREATE UNIQUE INDEX "bank_matches_journal_entry_line_id_key" ON "bank_matches"("journal_entry_line_id");

-- CreateIndex
CREATE INDEX "bank_matches_company_id_account_id_idx" ON "bank_matches"("company_id", "account_id");

-- CreateIndex
CREATE INDEX "bank_matches_statement_line_id_idx" ON "bank_matches"("statement_line_id");

-- CreateIndex
CREATE INDEX "bank_rules_company_id_idx" ON "bank_rules"("company_id");

-- AddForeignKey
ALTER TABLE "bank_import_mappings" ADD CONSTRAINT "bank_import_mappings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_import_mappings" ADD CONSTRAINT "bank_import_mappings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "bank_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_statement_line_id_fkey" FOREIGN KEY ("statement_line_id") REFERENCES "bank_statement_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_journal_entry_line_id_fkey" FOREIGN KEY ("journal_entry_line_id") REFERENCES "journal_entry_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_counter_account_id_fkey" FOREIGN KEY ("counter_account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_amount_check" CHECK ("amount" <> 0);
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_check" CHECK ("direction" IN ('IN', 'OUT') AND length(btrim("contains")) > 0);

-- Imported statements are evidence: never edited or deleted. Matches can be removed (unmatch).
GRANT SELECT, INSERT ON "bank_statements", "bank_statement_lines" TO erp_app;
REVOKE UPDATE, DELETE ON "bank_statements", "bank_statement_lines" FROM erp_app;
GRANT SELECT, INSERT, DELETE ON "bank_matches" TO erp_app;
REVOKE UPDATE ON "bank_matches" FROM erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_import_mappings", "bank_rules" TO erp_app;

INSERT INTO "permissions" ("id", "code", "description") VALUES
  (gen_random_uuid()::text, 'bank_reconciliation:read', 'View bank statements and reconciliation reports'),
  (gen_random_uuid()::text, 'bank_reconciliation:manage', 'Import bank statements, match them and post entries from unmatched lines')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" IN ('Admin', 'Accountant') AND p."code" LIKE 'bank_reconciliation:%'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
