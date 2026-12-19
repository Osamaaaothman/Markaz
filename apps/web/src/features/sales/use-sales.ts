import { newId } from "@erp/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

interface Page<T> {
  readonly data: readonly T[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export interface SalesLineView {
  readonly unitName?: string | null;
  readonly unitFactor?: string;
  readonly unitCode?: string | null;
  readonly id: string;
  readonly itemId: string | null;
  readonly description: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxCodeId: string;
  readonly taxRate: string;
  readonly netAmount: string;
  readonly taxAmount: string;
  readonly invoicedQuantity?: string;
  readonly deliveredQuantity?: string;
  // Quotations only: how much has already gone onto sales orders.
  readonly convertedQuantity?: string;
}

export interface SalesLinePayload {
  readonly unitName?: string | null;
  readonly itemId?: string;
  readonly description?: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxCodeId: string;
  readonly warehouseId?: string;
  readonly salesOrderLineId?: string;
  readonly goodsDeliveryNoteId?: string;
}

// ── Quotations ────────────────────────────────────────────────────────────────

export type QuotationStatus = "OPEN" | "CONVERTED" | "REJECTED" | "CANCELLED";

export interface QuotationSummary {
  readonly id: string;
  readonly number: string;
  readonly status: QuotationStatus;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerNameAr: string | null;
  readonly customerEmail: string | null;
  readonly quotationDate: string;
  readonly validUntil: string | null;
  readonly currency: string;
  readonly totalNet: string;
  readonly totalTax: string;
  readonly totalGross: string;
  readonly salesOrderId: string | null;
}

export interface QuotationDetail extends QuotationSummary {
  readonly notes: string | null;
  readonly lines: readonly SalesLineView[];
}

export function useQuotations(status: QuotationStatus | null) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["quotations", "list", status],
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<Page<QuotationSummary>>("/v1/quotations", {
          params: {
            limit: "50",
            ...(status ? { status } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("quotation:read"),
  });
}

export function useQuotation(id: string | null) {
  return useQuery({
    queryKey: ["quotations", "detail", id],
    queryFn: async () => (await apiClient.get<QuotationDetail>(`/v1/quotations/${id}`)).data,
    enabled: id !== null && id !== "",
    staleTime: 10_000,
  });
}

export interface CreateQuotationPayload {
  readonly customerId: string;
  readonly quotationDate: string;
  readonly validUntil?: string;
  readonly notes?: string;
  readonly lines: readonly SalesLinePayload[];
}

export function useCreateQuotation(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreateQuotationPayload) =>
      (
        await apiClient.post<QuotationSummary>("/v1/quotations", payload, {
          headers: { "Idempotency-Key": submissionKey ?? newId() },
        })
      ).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["quotations"] }),
  });
}

export function useQuotationAction(id: string, action: "reject" | "cancel" | "convert") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await apiClient.post<{ id: string }>(`/v1/quotations/${id}/${action}`, {})).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["quotations"] });
      void qc.invalidateQueries({ queryKey: ["salesOrders"] });
    },
  });
}

export interface QuotationSelection {
  readonly quotationLineId: string;
  readonly quantity: string;
}

// Creates a sales order from all or part of an open quotation.
export function useConvertQuotation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lines: readonly QuotationSelection[]) =>
      (await apiClient.post<{ id: string; number: string }>(`/v1/quotations/${id}/convert`, { lines })).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["quotations"] });
      void qc.invalidateQueries({ queryKey: ["salesOrders"] });
    },
  });
}

export interface QuotationEmailPreview {
  readonly text: string;
  readonly deliveryConfigured: boolean;
  readonly html: string;
  readonly subject: string;
  readonly defaultRecipient: string | null;
}

export function usePreviewQuotationEmail(id: string) {
  return useMutation({
    meta: { feedback: "silent" },
    mutationFn: async (language: "en" | "ar") =>
      (
        await apiClient.post<QuotationEmailPreview>(`/v1/quotations/${id}/email/preview`, {
          language,
        })
      ).data,
  });
}

export function useSendQuotationEmail(id: string, submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { successKey: "feedback.sent" },
    mutationFn: async (payload: { to: string; language: "en" | "ar" }) =>
      (
        await apiClient.post<{ sentAt: string }>(`/v1/quotations/${id}/email/send`, payload, {
          headers: { "Idempotency-Key": submissionKey ?? newId() },
        })
      ).data,
    onSettled: () => qc.invalidateQueries({ queryKey: ["quotationEmails", id] }),
  });
}

// ── Sales orders ──────────────────────────────────────────────────────────────

export type SalesOrderStatus = "OPEN" | "PARTIALLY_INVOICED" | "INVOICED" | "CANCELLED";

export interface SalesOrderSummary {
  readonly id: string;
  readonly number: string;
  readonly status: SalesOrderStatus;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerNameAr: string | null;
  readonly orderDate: string;
  readonly currency: string;
  readonly totalNet: string;
  readonly totalTax: string;
  readonly totalGross: string;
}

export interface SalesOrderDetail extends SalesOrderSummary {
  readonly notes: string | null;
  readonly lines: readonly SalesLineView[];
}

export function useSalesOrders(status: SalesOrderStatus | null) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["salesOrders", "list", status],
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<Page<SalesOrderSummary>>("/v1/sales-orders", {
          params: {
            limit: "50",
            ...(status ? { status } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("sales_order:read"),
  });
}

export function useSalesOrder(id: string | null) {
  return useQuery({
    queryKey: ["salesOrders", "detail", id],
    queryFn: async () => (await apiClient.get<SalesOrderDetail>(`/v1/sales-orders/${id}`)).data,
    enabled: id !== null && id !== "",
    staleTime: 5_000,
  });
}

export interface CreateSalesOrderPayload {
  readonly creditOverrideReason?: string;
  readonly customerId: string;
  readonly orderDate: string;
  readonly notes?: string;
  readonly lines: readonly SalesLinePayload[];
}

export function useCreateSalesOrder(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreateSalesOrderPayload) =>
      (
        await apiClient.post<{ id: string; number: string }>("/v1/sales-orders", payload, {
          headers: { "Idempotency-Key": submissionKey ?? newId() },
        })
      ).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["salesOrders"] }),
  });
}

export function useCancelSalesOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await apiClient.post<{ id: string }>(`/v1/sales-orders/${id}/cancel`, {})).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["salesOrders"] }),
  });
}

// ── Goods delivery notes ─────────────────────────────────────────────────────
// A storekeeper's handover record printed before the invoice: no prices, no stock movement
// (docs/01-OPEN-DECISIONS.md E1). Optional, not a gate before invoicing.

export interface GoodsDeliveryNoteLineView {
  readonly unitName?: string | null;
  readonly unitFactor?: string;
  readonly unitCode?: string | null;
  readonly id: string;
  readonly salesOrderLineId: string;
  readonly itemId: string | null;
  readonly itemCode: string | null;
  readonly itemName: string | null;
  readonly itemNameAr: string | null;
  readonly description: string;
  readonly quantity: string;
}

export interface GoodsDeliveryNoteSummary {
  readonly billingLines?: readonly {
    readonly salesOrderLineId: string;
    readonly deliveredQuantity: string;
    readonly invoicedQuantity: string;
    readonly remainingQuantity: string;
  }[];
  readonly id: string;
  readonly number: string;
  readonly salesOrderId: string;
  readonly salesOrderNumber: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerNameAr: string | null;
  readonly deliveryDate: string;
  readonly driverName: string | null;
  readonly receiverName: string | null;
  readonly lineCount: number;
  readonly warehouseId: string | null;
  readonly warehouseName: string | null;
  readonly warehouseNameAr: string | null;
}

export interface GoodsDeliveryNoteDetail extends GoodsDeliveryNoteSummary {
  readonly notes: string | null;
  readonly createdBy: string;
  readonly lines: readonly GoodsDeliveryNoteLineView[];
}

export function useGoodsDeliveryNotes(salesOrderId: string | null) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["goodsDeliveryNotes", "list", salesOrderId],
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<Page<GoodsDeliveryNoteSummary>>("/v1/goods-delivery-notes", {
          params: {
            limit: "50",
            ...(salesOrderId ? { salesOrderId } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("sales_delivery_note:read"),
  });
}

export function useGoodsDeliveryNote(id: string | null) {
  return useQuery({
    queryKey: ["goodsDeliveryNotes", "detail", id],
    queryFn: async () => (await apiClient.get<GoodsDeliveryNoteDetail>(`/v1/goods-delivery-notes/${id}`)).data,
    enabled: id !== null && id !== "",
    staleTime: 10_000,
  });
}

export interface GoodsDeliveryNoteLinePayload {
  readonly salesOrderLineId: string;
  readonly quantity: string;
  readonly description?: string;
}

export interface CreateGoodsDeliveryNotePayload {
  readonly salesOrderId: string;
  readonly deliveryDate: string;
  readonly warehouseId?: string;
  readonly driverName?: string;
  readonly receiverName?: string;
  readonly notes?: string;
  readonly lines: readonly GoodsDeliveryNoteLinePayload[];
}

export function useCreateGoodsDeliveryNote(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreateGoodsDeliveryNotePayload) =>
      (
        await apiClient.post<{ id: string; number: string }>("/v1/goods-delivery-notes", payload, {
          headers: { "Idempotency-Key": submissionKey ?? newId() },
        })
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["goodsDeliveryNotes"] });
      void qc.invalidateQueries({ queryKey: ["salesOrders"] });
    },
  });
}

// ── Invoices and credit notes ─────────────────────────────────────────────────

export interface SalesInvoiceSummary {
  readonly settlementStatus: "OPEN" | "PARTIAL" | "SETTLED" | "OVERDUE" | "RECORDED";
  readonly outstandingAmount: string | null;
  readonly id: string;
  readonly documentType: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  readonly number: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerNameAr: string | null;
  readonly originalInvoiceId: string | null;
  readonly invoiceDate: string;
  readonly actualDeliveryDate?: string | null;
  readonly dueDate: string | null;
  readonly currency: string;
  readonly totalNet: string;
  readonly totalTax: string;
  readonly totalGross: string;
  // Set when the invoice was voided after ZATCA rejected it.
  readonly voidedAt?: string | null;
}

export interface SalesInvoiceDetail extends SalesInvoiceSummary {
  readonly journalEntryId: string;
  readonly salesOrder: { readonly id: string; readonly number: string } | null;
  readonly goodsDeliveryNote: { readonly id: string; readonly number: string } | null;
  readonly stockCostStatus?: "FINAL" | "PROVISIONAL" | "PENDING";
  readonly notes: string | null;
  readonly customerVatNumber: string | null;
  readonly customerCommercialRegistration: string | null;
  readonly customerPhone?: string | null;
  readonly customerEmail?: string | null;
  readonly customerCountryCode?: string | null;
  readonly customerStreetName: string | null;
  readonly customerAdditionalStreetName: string | null;
  readonly customerBuildingNumber: string | null;
  readonly customerAdditionalNumber: string | null;
  readonly customerDistrict: string | null;
  readonly customerCity: string | null;
  readonly customerPostalCode: string | null;
  readonly lines: readonly {
    readonly id: string;
    readonly taxCodeId: string;
    readonly unitName?:string|null;
    readonly unitFactor?:string;
    readonly originalLineId: string | null;
    readonly salesOrderLineId?: string | null;
    readonly goodsDeliveryNote?: { readonly id: string; readonly number: string } | null;
    readonly returnableQuantity: string;
    readonly itemId: string | null;
    readonly warehouseId: string | null;
    readonly warehouseName: string | null;
    readonly warehouseNameAr: string | null;
    readonly description: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly netAmount: string;
    readonly taxRate: string;
    readonly taxAmount: string;
  }[];
}

export function useSalesInvoices(documentType: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE" | null, goodsDeliveryNoteId?: string) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["salesInvoices", "list", documentType, goodsDeliveryNoteId],
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<Page<SalesInvoiceSummary>>("/v1/sales-invoices", {
          params: {
            limit: "50",
            ...(documentType ? { documentType } : {}),
            ...(goodsDeliveryNoteId ? { goodsDeliveryNoteId } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("sales_invoice:read"),
  });
}

export function useSalesInvoice(id: string) {
  return useQuery({
    queryKey: ["salesInvoices", "detail", id],
    queryFn: async () => (await apiClient.get<SalesInvoiceDetail>(`/v1/sales-invoices/${id}`)).data,
    enabled: id !== "",
    staleTime: 10_000,
  });
}

export interface CreateSalesInvoicePayload {
  readonly creditOverrideReason?: string;
  readonly actualDeliveryDate?: string;
  readonly customerId: string;
  readonly goodsDeliveryNoteId?: string;
  readonly invoiceDate: string;
  readonly dueDate?: string;
  readonly notes?: string;
  readonly lines: readonly SalesLinePayload[];
  // Required only when the company has more than one active ZATCA issuing unit.
  readonly egsUnitId?: string;
  // UNCL4461: 10=cash, 42=bank transfer, 48=card. Backend defaults to "42" if omitted.
  readonly paymentMeansCode?: string;
}

function invalidateAfterPosting(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: ["salesInvoices"] });
  void qc.invalidateQueries({ queryKey: ["goodsDeliveryNotes"] });
  void qc.invalidateQueries({ queryKey: ["salesOrders"] });
  void qc.invalidateQueries({ queryKey: ["stockLevels"] });
  void qc.invalidateQueries({ queryKey: ["stockMovements"] });
  void qc.invalidateQueries({ queryKey: ["payments"] });
  void qc.invalidateQueries({ queryKey: ["reports"] });
  void qc.invalidateQueries({ queryKey: ["accountBalances"] });
}

export function useCreateSalesInvoice(submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreateSalesInvoicePayload) =>
      (
        await apiClient.post<{ id: string; number: string; totalGross: string }>(
          "/v1/sales-invoices",
          payload,
          {
            // docs/04-DATA-MODEL-RULES.md §6: a fresh Idempotency-Key per genuine submission.
            headers: { "Idempotency-Key": submissionKey ?? newId() },
          },
        )
      ).data,
    onSuccess: () => invalidateAfterPosting(qc),
  });
}

export interface CreditNotePayload {
  readonly creditDate: string;
  readonly notes?: string;
  readonly lines: readonly {
    readonly originalLineId?: string;
    readonly warehouseId?: string;
    readonly description: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly taxCodeId: string;
  }[];
}

export function useCreateCreditNote(invoiceId: string, submissionKey?: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreditNotePayload) =>
      (
        await apiClient.post<{ id: string; number: string }>(
          `/v1/sales-invoices/${invoiceId}/credit-notes`,
          payload,
          {
            headers: { "Idempotency-Key": submissionKey ?? newId() },
          },
        )
      ).data,
    onSuccess: () => invalidateAfterPosting(qc),
  });
}

export interface DebitNotePayload {
  readonly debitDate: string;
  readonly notes?: string;
  readonly lines: readonly {
    readonly description: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly taxCodeId: string;
  }[];
}

// Voids an invoice ZATCA rejected (reversing entry, stock back) so a corrected one can be issued.
export function useVoidRejectedInvoice(invoiceId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (reason: string) =>
      (await apiClient.post<{ id: string; journalEntryId: string }>(`/v1/sales-invoices/${invoiceId}/void-rejected`, { reason })).data,
    onSuccess: () => {
      invalidateAfterPosting(qc);
      for (const key of ["fixedAssets", "fixedAssetReports", "depreciationRuns"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

export function useCreateDebitNote(invoiceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: DebitNotePayload) =>
      (
        await apiClient.post<{ id: string; number: string }>(
          `/v1/sales-invoices/${invoiceId}/debit-notes`,
          payload,
          {
            headers: { "Idempotency-Key": newId() },
          },
        )
      ).data,
    onSuccess: () => invalidateAfterPosting(qc),
  });
}
