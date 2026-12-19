-- Credit limits and payment terms (NEXT-4). Expand-only; the check is OFF until a company turns it on.
-- Rollback: drop the four columns, their checks and the three permissions.
ALTER TABLE "companies" ADD COLUMN "credit_check_mode" TEXT NOT NULL DEFAULT 'OFF';
ALTER TABLE "companies" ADD COLUMN "credit_overdue_days" INTEGER;
ALTER TABLE "parties" ADD COLUMN "credit_limit" DECIMAL(19,4);
ALTER TABLE "parties" ADD COLUMN "payment_term_days" INTEGER;

ALTER TABLE "companies" ADD CONSTRAINT "companies_credit_check" CHECK ("credit_check_mode" IN ('OFF', 'WARN', 'BLOCK') AND ("credit_overdue_days" IS NULL OR "credit_overdue_days" >= 0));
ALTER TABLE "parties" ADD CONSTRAINT "parties_credit_check" CHECK (("credit_limit" IS NULL OR "credit_limit" >= 0) AND ("payment_term_days" IS NULL OR "payment_term_days" BETWEEN 0 AND 730));

INSERT INTO "permissions" ("id", "code", "description") VALUES
  (gen_random_uuid()::text, 'credit_control:read', 'View credit limits, payment terms and customer exposure'),
  (gen_random_uuid()::text, 'credit_control:manage', 'Set the credit policy, customer limits and payment terms'),
  (gen_random_uuid()::text, 'credit_limit:override', 'Sell past a credit limit or to an overdue customer, with a reason')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE (r."name" = 'Admin' AND p."code" IN ('credit_control:read', 'credit_control:manage', 'credit_limit:override'))
   OR (r."name" = 'Accountant' AND p."code" IN ('credit_control:read', 'credit_control:manage', 'credit_limit:override'))
   OR (r."name" = 'Sales' AND p."code" = 'credit_control:read')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
