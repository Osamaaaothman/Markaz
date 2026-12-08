import { newId } from "@erp/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export interface StockCountLineInput {
  readonly itemId: string;
  readonly countedQuantity: string;
  readonly unitCostIfNoStock?: string;
}

export interface RecordStockCountInput {
  readonly warehouseId: string;
  readonly documentDate: string;
  readonly lines: readonly StockCountLineInput[];
}

export interface StockCountSummary {
  readonly id: string;
  readonly number: string;
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly warehouseNameAr: string | null;
  readonly documentDate: string;
  readonly isPosted: boolean;
  readonly lineCount: number;
}

export interface StockCountLineDetail {
  readonly lineNumber: number;
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly itemNameAr: string | null;
  readonly unit: string;
  readonly systemQuantity: string;
  readonly countedQuantity: string;
  readonly difference: string;
  readonly unitCost: string;
}

export interface StockCountDetail extends StockCountSummary {
  readonly postedAt: string | null;
  readonly journalEntryId: string | null;
  readonly lines: readonly StockCountLineDetail[];
}

export function useStockCount(id: string) {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["stockCounts", "detail", id],
    queryFn: async () => (await apiClient.get<StockCountDetail>(`/v1/stock-counts/${id}`)).data,
    enabled: can("stock_count:read") && id !== "",
  });
}

export function useStockCounts(unpostedOnly: boolean) {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["stockCounts", { unpostedOnly }],
    queryFn: async () =>
      (
        await apiClient.get<StockCountSummary[]>("/v1/stock-counts", {
          params: unpostedOnly ? { unpostedOnly: "true" } : {},
        })
      ).data,
    staleTime: 15_000,
    enabled: can("stock_count:read"),
  });
}

export function useRecordStockCount(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (input: RecordStockCountInput) =>
      (await apiClient.post<{ id: string; number: string }>("/v1/stock-counts", input, { headers: { "Idempotency-Key": submissionKey ?? newId() } })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["stockCounts"] }),
  });
}

export function usePostStockCount() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successKey: "feedback.posted" },
    mutationFn: async (countId: string) => {
      const idempotencyKey = newId();
      return (
        await apiClient.post<{ id: string; journalEntryId: string | null }>(
          `/v1/stock-counts/${countId}/post`,
          {},
          { headers: { "Idempotency-Key": idempotencyKey } },
        )
      ).data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["stockCounts"] });
      void qc.invalidateQueries({ queryKey: ["stockLevels"] });
      void qc.invalidateQueries({ queryKey: ["accountBalances"] });
    },
  });
}

export function useStockCountMissingAccounts() {
  return useQuery({
    queryKey: ["stockCounts", "missingAccounts"],
    queryFn: async () => (await apiClient.get<{ missing: readonly string[] }>("/v1/stock-counts/missing-accounts")).data.missing,
    staleTime: 0,
  });
}
