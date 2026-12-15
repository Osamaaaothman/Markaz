import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { usePermissions } from "../../shared/auth/use-permissions";

// Report drill-down: an account on a report opens its ledger. Synthetic rows (no id) stay plain text.
export function AccountDrillLink({ accountId, from, to, children }: { accountId: string; from?: string; to?: string; children: ReactNode }): React.JSX.Element {
  const { can } = usePermissions();
  if (!accountId || !can("journal_entry:read")) return <>{children}</>;
  const params = new URLSearchParams({ account: accountId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  return <Link to={`/accounting/account-statement?${params.toString()}`}>{children}</Link>;
}
