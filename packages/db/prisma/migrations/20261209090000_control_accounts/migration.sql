-- Control accounts (WEAK-1): an account owned by a subledger refuses manual journal lines.
ALTER TABLE "accounts" ADD COLUMN "control_source" TEXT;
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_control_source_check"
  CHECK ("control_source" IS NULL OR "control_source" IN ('AR', 'AP', 'INVENTORY', 'VAT', 'FIXED_ASSETS'));

-- Why a manual entry was allowed to touch a control account. Written with the entry, immutable like the rest of it.
ALTER TABLE "journal_entries" ADD COLUMN "control_override_reason" TEXT;

-- Backfill from what the company has already configured.
UPDATE "accounts" a SET "control_source" = CASE m."key"
    WHEN 'ACCOUNTS_RECEIVABLE' THEN 'AR'
    WHEN 'ACCOUNTS_PAYABLE' THEN 'AP'
    WHEN 'INVENTORY' THEN 'INVENTORY'
    ELSE 'VAT' END
  FROM "account_mappings" m
  WHERE m."account_id" = a."id" AND m."company_id" = a."company_id"
    AND m."key" IN ('ACCOUNTS_RECEIVABLE', 'ACCOUNTS_PAYABLE', 'INVENTORY', 'VAT_INPUT', 'VAT_OUTPUT');

-- Customer and supplier accounts kept under the mapped ledger groups.
WITH RECURSIVE tree AS (
  SELECT a."id", a."company_id", CASE m."key" WHEN 'CUSTOMER_LEDGER_PARENT' THEN 'AR' ELSE 'AP' END AS source
    FROM "account_mappings" m JOIN "accounts" a ON a."id" = m."account_id" AND a."company_id" = m."company_id"
    WHERE m."key" IN ('CUSTOMER_LEDGER_PARENT', 'SUPPLIER_LEDGER_PARENT')
  UNION ALL
  SELECT c."id", c."company_id", t.source FROM "accounts" c JOIN tree t ON c."parent_id" = t."id" AND c."company_id" = t."company_id"
)
UPDATE "accounts" a SET "control_source" = t.source FROM tree t
  WHERE a."id" = t."id" AND a."is_postable" AND a."control_source" IS NULL;

UPDATE "accounts" a SET "control_source" = 'FIXED_ASSETS'
  FROM "fixed_asset_categories" c
  WHERE c."company_id" = a."company_id" AND a."id" IN (c."asset_account_id", c."accumulated_depreciation_account_id")
    AND a."control_source" IS NULL;

-- The override is its own permission, held by Admin only.
INSERT INTO "permissions" ("id", "code", "description")
VALUES (gen_random_uuid()::text, 'journal_entry:override_control', 'Post a manual entry to a control account, with a recorded reason')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" = 'Admin' AND p."code" = 'journal_entry:override_control'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
