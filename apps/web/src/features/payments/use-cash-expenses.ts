import { newId, type ExpenseTaxMode } from "@erp/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export interface CashExpenseSummary {
  readonly id: string;
  readonly number: string;
  readonly expenseDate: string;
  readonly amount: string;
  readonly currency: string;
  readonly cashAccountCode: string;
  readonly cashAccountName: string;
  readonly cashAccountNameAr: string | null;
  readonly lineCount: number;
  readonly description: string | null;
  readonly reference: string | null;
}

export interface CashExpenseLineDetail {
  readonly id: string;
  readonly expenseAccountId: string;
  readonly expenseAccountCode: string;
  readonly expenseAccountName: string;
  readonly expenseAccountNameAr: string | null;
  readonly amount: string;
  readonly taxMode: ExpenseTaxMode;
  readonly taxRate: string;
  readonly taxAmount: string;
  readonly total: string;
  readonly costCenterRef: string | null;
  readonly description: string | null;
  readonly supplierName: string | null;
  readonly supplierVatNumber: string | null;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
}

export interface CashExpenseDetail extends CashExpenseSummary {
  readonly journalEntryId: string;
  readonly lines: readonly CashExpenseLineDetail[];
}

interface Page<T> {
  readonly data: readonly T[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export function useCashExpense(id: string) {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["cashExpense", id],
    queryFn: async () => (await apiClient.get<CashExpenseDetail>(`/v1/cash-expenses/${id}`)).data,
    enabled: id !== "" && can("cash_expense:read"),
  });
}

export function useCashExpenses() {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["cashExpenses", "list"],
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<Page<CashExpenseSummary>>("/v1/cash-expenses", { params: { limit: "50", ...(pageParam ? { cursor: pageParam } : {}) } })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("cash_expense:read"),
  });
}

// One expense account line of a cash expense; cost center and note are optional per line.
export interface CashExpenseLinePayload {
  readonly costCenterId?: string;
  readonly expenseAccountId: string;
  readonly amount: string;
  readonly taxMode?: ExpenseTaxMode;
  readonly taxCodeId?: string;
  readonly costCenterRef?: string;
  readonly description?: string;
  readonly supplierName?: string;
  readonly supplierVatNumber?: string;
  readonly supplierInvoiceNumber?: string;
  readonly supplierInvoiceDate?: string;
}

export interface CreateCashExpensePayload {
  readonly expenseDate: string;
  readonly cashAccountId: string;
  readonly lines: readonly CashExpenseLinePayload[];
  readonly description?: string;
  readonly reference?: string;
}

export function useCreateCashExpense(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreateCashExpensePayload) =>
      (
        await apiClient.post<{ id: string; number: string; journalEntryId: string }>("/v1/cash-expenses", payload, {
          headers: { "Idempotency-Key": submissionKey ?? newId() },
        })
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["cashExpenses"] });
      void qc.invalidateQueries({ queryKey: ["accountBalances"] });
    },
  });
}
