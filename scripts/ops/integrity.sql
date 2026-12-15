-- Checks run on a restored copy (WEAK-4). Each line prints "name|value"; restore-drill.sh judges them.
SELECT 'unbalanced_entries|' || count(*) FROM (
  SELECT journal_entry_id FROM journal_entry_lines GROUP BY journal_entry_id
  HAVING sum(debit) <> sum(credit) OR sum(base_debit) <> sum(base_credit)) x;
-- A hole inside one prefix of journal / invoice numbers. A change of number format mid-year can also show here.
SELECT 'number_gaps|' || coalesce(sum(missing), 0) FROM (
  SELECT max(seq) - min(seq) + 1 - count(DISTINCT seq) AS missing FROM (
    SELECT company_id, kind, regexp_replace(number, '\d+$', '') AS head, substring(number FROM '\d+$')::bigint AS seq FROM (
      SELECT company_id, 'journal' AS kind, number FROM journal_entries
      UNION ALL SELECT company_id, 'sales', number FROM sales_invoices
      UNION ALL SELECT company_id, 'payment', number FROM payments
    ) d WHERE number ~ '\d+$'
  ) n GROUP BY company_id, kind, head) g;
