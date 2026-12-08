-- Row counts and totals recorded at backup time and compared after a restore.
SELECT 'companies|' || count(*) FROM companies;
SELECT 'journal_lines|' || count(*) FROM journal_entry_lines;
SELECT 'journal_debit|' || coalesce(sum(base_debit), 0) FROM journal_entry_lines;
SELECT 'sales_invoices|' || count(*) FROM sales_invoices;
SELECT 'payments|' || count(*) FROM payments;
SELECT 'audit_log|' || count(*) FROM audit_log;
SELECT 'attachments|' || count(*) FROM attachments;
