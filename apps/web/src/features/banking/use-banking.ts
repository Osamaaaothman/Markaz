import { newId } from "@erp/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export interface LedgerLine {
  readonly id: string;
  readonly date: string;
  readonly amount: string;
  readonly number: string;
  readonly description: string | null;
  readonly reference: string | null;
}

export interface StatementLine {
  readonly id: string;
  readonly date: string;
  readonly amount: string;
  readonly description: string;
  readonly reference: string | null;
  readonly matches: readonly LedgerLine[];
  readonly suggestedRule: { readonly id: string; readonly counterAccountId: string; readonly contains: string } | null;
}

export interface BankReport {
  readonly asOf: string;
  readonly currency: string;
  readonly bookBalance: string;
  readonly statementBalance: string | null;
  readonly outstandingDeposits: string;
  readonly outstandingPayments: string;
  readonly unmatchedStatementTotal: string;
  readonly unmatchedStatementCount: number;
  readonly difference: string | null;
  readonly outstanding: readonly LedgerLine[];
  readonly outstandingTruncated: boolean;
}

export interface BankRule {
  readonly id: string;
  readonly contains: string;
  readonly direction: "IN" | "OUT";
  readonly counterAccountId: string;
  readonly counterAccount: { readonly code: string; readonly name: string; readonly nameAr: string | null };
}

export interface CsvMapping {
  date: string;
  dateOrder: "YMD" | "DMY" | "MDY";
  amount?: string;
  moneyIn?: string;
  moneyOut?: string;
  description: string;
  reference?: string;
  balance?: string;
}

export type LineStatus = "UNMATCHED" | "MATCHED" | "ALL";

interface Page<T> {
  readonly data: readonly T[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

const BASE = "/v1/bank-reconciliation";

export function useStatementLines(accountId: string, status: LineStatus) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["bank", "lines", accountId, status],
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<Page<StatementLine>>(`${BASE}/lines`, { params: { accountId, status, ...(pageParam ? { cursor: pageParam } : {}) } })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    enabled: accountId !== "" && can("bank_reconciliation:read"),
  });
}

export function useCandidates(lineId: string) {
  return useQuery({
    queryKey: ["bank", "candidates", lineId],
    queryFn: async () => (await apiClient.get<LedgerLine[]>(`${BASE}/lines/${lineId}/candidates`)).data,
    enabled: lineId !== "",
    staleTime: 0,
  });
}

export function useBankReport(accountId: string, asOf: string) {
  return useQuery({
    queryKey: ["bank", "report", accountId, asOf],
    queryFn: async () => (await apiClient.get<BankReport>(`${BASE}/report`, { params: { accountId, asOf } })).data,
    enabled: accountId !== "",
    staleTime: 0,
  });
}

export function useBankRules() {
  return useQuery({ queryKey: ["bank", "rules"], queryFn: async () => (await apiClient.get<BankRule[]>(`${BASE}/rules`)).data });
}

export function useImportMapping(accountId: string) {
  return useQuery({
    queryKey: ["bank", "mapping", accountId],
    queryFn: async () => (await apiClient.get<{ mapping: CsvMapping | null }>(`${BASE}/mapping`, { params: { accountId } })).data.mapping,
    enabled: accountId !== "",
  });
}

// Every write changes lines, candidates and the report together, so they share one cache prefix.
function useBankMutation<V, R>(run: (variables: V) => Promise<R>, dialog = false) {
  const qc = useQueryClient();
  return useMutation({
    ...(dialog ? { meta: { feedback: "silent" as const } } : {}),
    mutationFn: run,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bank"] });
      void qc.invalidateQueries({ queryKey: ["accountBalances"] });
    },
  });
}

export interface ImportPayload {
  accountId: string;
  fileName: string;
  format: "CSV" | "OFX" | "MT940" | "CAMT053";
  rows?: Record<string, string>[];
  mapping?: CsvMapping;
  content?: string;
  closingBalance?: string;
}

export const useImportStatement = () =>
  useBankMutation(async (payload: ImportPayload) => (await apiClient.post<{ imported: number; skipped: number }>(`${BASE}/statements`, payload)).data, true);
export const useAutoMatch = () =>
  useBankMutation(async (accountId: string) => (await apiClient.post<{ matched: number }>(`${BASE}/auto-match`, { accountId })).data, true);
export const useMatch = () =>
  useBankMutation(async (v: { lineId: string; journalEntryLineIds: string[] }) =>
    (await apiClient.post<{ ok?: boolean }>(`${BASE}/lines/${v.lineId}/match`, { journalEntryLineIds: v.journalEntryLineIds })).data);
export const useUnmatch = () => useBankMutation(async (lineId: string) => (await apiClient.post<{ ok?: boolean }>(`${BASE}/lines/${lineId}/unmatch`)).data);
export const useCreateBankEntry = () =>
  useBankMutation(async (v: { lineId: string; counterAccountId: string; description?: string; key?: string }) =>
    (
      await apiClient.post<{ ok?: boolean }>(`${BASE}/lines/${v.lineId}/entry`, { counterAccountId: v.counterAccountId, ...(v.description ? { description: v.description } : {}) }, { headers: { "Idempotency-Key": v.key ?? newId() } })
    ).data);
export const useSetCleared = () =>
  useBankMutation(async (v: { accountId: string; journalEntryLineIds: string[]; cleared: boolean }) => (await apiClient.post<{ ok?: boolean }>(`${BASE}/cleared`, v)).data);
export const useCreateBankRule = () =>
  useBankMutation(async (v: { contains: string; direction: "IN" | "OUT"; counterAccountId: string }) => (await apiClient.post<{ ok?: boolean }>(`${BASE}/rules`, v)).data);
export const useDeleteBankRule = () => useBankMutation(async (id: string) => (await apiClient.delete<{ ok?: boolean }>(`${BASE}/rules/${id}`)).data);
