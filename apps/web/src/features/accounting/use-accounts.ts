import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export interface AccountSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly type: string;
  // DEBIT | CREDIT. A contra account (accumulated depreciation) is type ASSET with a CREDIT balance.
  readonly normalBalance?: string;
  // Set when a subledger owns the account; a manual entry on it is refused without an override.
  readonly controlSource?: string | null;
}

// Reference data — long staleTime (docs/08-FRONTEND-I18N-RULES.md §2).
export function useAccounts() {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["accounts"],
    queryFn: async () => (await apiClient.get<AccountSummary[]>("/v1/accounts")).data,
    staleTime: 5 * 60_000,
    enabled: can("account:read"),
  });
}
