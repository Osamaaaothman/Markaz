-- Large synthetic company for report timings (WEAK-10): 3 years, 50k sales invoices (200k lines),
-- 2.5k credit notes,
-- 250k journal entries (1M lines), 35k receipts. THROWAWAY DATABASES ONLY (name must start with "perf").
-- Run as the database owner: psql -v ON_ERROR_STOP=1 -d perf -f scripts/perf/seed.sql
DO $$ BEGIN
  IF current_database() NOT LIKE 'perf%' THEN RAISE EXCEPTION 'refusing to seed database %', current_database(); END IF;
END $$;
BEGIN;
-- Rows are built balanced by construction and checked at the end; per-row triggers would dominate the load.
SET LOCAL session_replication_role = replica;

INSERT INTO companies (id, name, updated_at) VALUES ('perfco', 'Performance fixture', now());
INSERT INTO fiscal_years (id, company_id, name, start_date, end_date, updated_at)
SELECT 'fy' || y, 'perfco', 'FY' || y, make_date(y, 1, 1), make_date(y, 12, 31), now() FROM generate_series(2024, 2026) y;
INSERT INTO fiscal_periods (id, company_id, fiscal_year_id, period_number, start_date, end_date, updated_at)
SELECT 'fp' || y || '-' || m, 'perfco', 'fy' || y, m, make_date(y, m, 1), (make_date(y, m, 1) + interval '1 month - 1 day')::date, now()
FROM generate_series(2024, 2026) y, generate_series(1, 12) m;

INSERT INTO accounts (id, company_id, ref, code, name, type, normal_balance, updated_at)
SELECT 'a' || n, 'perfco', 'ACC-' || n, lpad(n::text, 4, '0'), 'Account ' || n,
       (ARRAY['ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE'])[1 + n % 5],
       CASE WHEN n % 5 IN (0, 4) THEN 'DEBIT' ELSE 'CREDIT' END, now()
FROM generate_series(1, 300) n;
INSERT INTO parties (id, company_id, ref, name, kind, updated_at)
SELECT 'c' || n, 'perfco', 'CUS-' || n, 'Customer ' || n, 'CUSTOMER', now() FROM generate_series(1, 2000) n;
INSERT INTO tax_codes (id, company_id, code, name, rate, treatment, updated_at) VALUES ('vat15', 'perfco', 'VAT15', 'VAT 15', 15, 'STANDARD', now());

INSERT INTO journal_entries (id, company_id, fiscal_period_id, number, entry_date, posting_date, currency, source_module, source_document_type, source_document_id, actor_id, correlation_id, idempotency_key)
SELECT 'je' || n, 'perfco', 'fp' || extract(year FROM d)::int || '-' || extract(month FROM d)::int, 'JE-' || n, d, d, 'SAR', 'sales', 'sales_invoice', 'si' || n, 'perf', 'perf', 'k' || n
FROM (SELECT n, date '2024-01-01' + (n % 1095) AS d FROM generate_series(1, 250000) n) s;
INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, base_debit, base_credit, line_number)
SELECT 'jl' || n || '-' || l, 'je' || n, 'a' || (1 + (n * 7 + l * 13) % 300),
       CASE WHEN l <= 2 THEN amount ELSE 0 END, CASE WHEN l > 2 THEN amount ELSE 0 END,
       CASE WHEN l <= 2 THEN amount ELSE 0 END, CASE WHEN l > 2 THEN amount ELSE 0 END, l
FROM (SELECT n, (100 + n % 900)::numeric AS amount FROM generate_series(1, 250000) n) s, generate_series(1, 4) l;

INSERT INTO sales_invoices (id, company_id, document_type, number, customer_id, invoice_date, due_date, currency, total_net, total_tax, total_gross, journal_entry_id, actor_id, correlation_id)
SELECT 'si' || n, 'perfco', 'INVOICE', 'INV-' || n, 'c' || (1 + n % 2000), d::timestamptz, d + 30, 'SAR', 400, 60, 460, 'je' || n, 'perf', 'perf'
FROM (SELECT n, date '2024-01-01' + (n % 1095) AS d FROM generate_series(1, 50000) n) s;
INSERT INTO sales_invoice_lines (id, sales_invoice_id, description, quantity, unit_price, net_amount, tax_code_id, tax_rate, tax_amount, line_number)
SELECT 'sl' || n || '-' || l, 'si' || n, 'Line', 1, 100, 100, 'vat15', 15, 15, l FROM generate_series(1, 50000) n, generate_series(1, 4) l;

INSERT INTO sales_invoices (id, company_id, document_type, number, customer_id, original_invoice_id, invoice_date, currency, total_net, total_tax, total_gross, journal_entry_id, actor_id, correlation_id)
SELECT 'cn' || n, 'perfco', 'CREDIT_NOTE', 'CN-' || n, customer_id, id, invoice_date, 'SAR', 100, 15, 115, 'je' || (100000 + n), 'perf', 'perf'
FROM (SELECT n FROM generate_series(1, 2500) n) s JOIN sales_invoices si ON si.id = 'si' || (35000 + n * 6);

INSERT INTO payments (id, company_id, direction, number, party_id, payment_date, amount, currency, cash_account_id, method, journal_entry_id, actor_id, correlation_id)
SELECT 'p' || n, 'perfco', 'RECEIPT', 'RCT-' || n, 'c' || (1 + n % 2000), date '2024-01-01' + (n % 1095), 460, 'SAR', 'a5', 'CASH', 'je' || (50000 + n), 'perf', 'perf'
FROM generate_series(1, 35000) n;
INSERT INTO payment_allocations (id, company_id, payment_id, sales_invoice_id, amount)
SELECT 'pa' || n, 'perfco', 'p' || n, 'si' || n, 460 FROM generate_series(1, 35000) n;
COMMIT;

ANALYZE;
SELECT (SELECT count(*) FROM journal_entry_lines) AS journal_lines,
       (SELECT count(*) FROM sales_invoice_lines) AS invoice_lines,
       (SELECT sum(debit) - sum(credit) FROM journal_entry_lines) AS imbalance;
