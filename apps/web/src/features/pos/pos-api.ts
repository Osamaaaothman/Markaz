import { isAxiosError } from "axios";
import { apiClient } from "../../shared/api/client";
import type { BarcodeRule, CartLine, CatalogItem } from "./pos-cart";

export type TenderMethod = "CASH" | "CARD";

export interface Named {
  id: string;
  name: string;
  nameAr?: string | null;
}

export interface RegisterContext extends Named {
  code: string;
  warehouseId: string;
  walkInCustomerId: string;
  hasCard: boolean;
  blindClose: boolean;
  maxDiscountPercent: string;
  session: { id: string; number: string; mine: boolean } | null;
}

export interface PosContext {
  userId: string;
  currency: string;
  can: { approve: boolean; return: boolean; read: boolean; manage: boolean };
  registers: RegisterContext[];
  barcodeRules: BarcodeRule[];
  approvers: { id: string; email: string }[];
  warehouses: Named[];
}

export interface Quote {
  lines: { itemId: string; description: string; nameAr: string | null; quantity: string; listPrice: string; unitPrice: string; gross: string; discount: string; promotionId: string | null }[];
  net: string;
  tax: string;
  gross: string;
  payable: string;
  discount: string;
  manualDiscountPercent: string;
  hasPriceOverride: boolean;
}

export interface Approval {
  approverId: string;
  pin: string;
}

export interface Tender {
  method: TenderMethod;
  amount: string;
  reference?: string;
}

export interface SaleResult {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  payable: string;
  changeDue: string;
  receiptToken: string;
}

export interface CartBody {
  lines: CartLine[];
  invoiceDiscountPercent?: string;
  customerId?: string;
}

export interface Receipt {
  kind: "SALE" | "RETURN";
  number: string;
  issuedAt: string;
  company: { name: string; nameAr: string | null; vatNumber: string | null; address: string; phone: string | null };
  register: { width: number; header: string | null; footer: string | null };
  lines: { description: string; descriptionAr: string | null; quantity: string; total: string }[];
  net: string;
  tax: string;
  gross: string;
  payable: string;
  discount: string;
  cashReceived: string | null;
  change: string | null;
  payments: { method: string; amount: string }[];
  currency: string;
  qrImage: string | null;
  qrPending: boolean;
  receiptToken: string;
}

export interface FoundSale {
  invoiceId: string;
  number: string;
  invoiceDate: string;
  totalGross: string;
  methods: TenderMethod[];
  lines: { id: string; description: string; quantity: string; returnableQuantity: string; unitPrice: string; netAmount: string; taxAmount: string }[];
}

export interface SessionReport {
  sessionId: string;
  number: string;
  registerName: string;
  cashier: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  note: string | null;
  openingFloat: string;
  cashIn: string;
  cashOut: string;
  drawerOpens: number;
  salesCount: number;
  returnsCount: number;
  total: { sales: string; returns: string };
  tax: { sales: string; returns: string };
  discounts: string;
  byMethod: { method: string; sales: string; returns: string }[];
  byCategory: { category: string | null; quantity: string; net: string }[];
  topItems: { description: string; quantity: string; net: string }[];
  cash: { expected: string; counted: string | null; variance: string | null };
  card: { expected: string; counted: string | null; variance: string | null };
}

export interface PosCustomer extends Named {
  phone: string | null;
  points: string;
}

export interface HeldCart {
  id: string;
  label: string;
  cart: { lines: CartLine[]; invoiceDiscountPercent?: string; customer?: PosCustomer | null };
  createdAt: string;
}

export interface Catalog {
  asOf: string;
  items: CatalogItem[];
  stock: { itemId: string; quantity: string }[];
}

const get = async <T>(url: string, params?: Record<string, string | undefined>): Promise<T> => (await apiClient.get<T>(url, { params })).data;
const post = async <T>(url: string, body: unknown, key?: string): Promise<T> =>
  (await apiClient.post<T>(url, body, key ? { headers: { "Idempotency-Key": key } } : undefined)).data;

export const posApi = {
  context: () => get<PosContext>("/v1/pos/context"),
  catalog: (registerId: string, since?: string) => get<Catalog>(`/v1/pos/registers/${registerId}/catalog`, { since }),
  quote: (body: CartBody) => post<Quote>("/v1/pos/quote", body),
  checkout: (body: CartBody & { sessionId: string; expectedPayable: string; tenders: Tender[]; cashReceived?: string; approval?: Approval }, key: string) =>
    post<SaleResult>("/v1/pos/sales", body, key),
  findSale: (q: string) => get<FoundSale>("/v1/pos/sales/lookup", { q }),
  refund: (body: { sessionId: string; originalInvoiceId: string; lines: { originalLineId: string; quantity: string }[]; refundMethod: TenderMethod }, key: string) =>
    post<SaleResult>("/v1/pos/returns", body, key),
  recover: (sessionId: string, key: string) => get<{ transaction: SaleResult | null }>(`/v1/pos/sessions/${sessionId}/transactions/${encodeURIComponent(key)}`),
  receipt: (saleId: string) => get<Receipt>(`/v1/pos/sales/${saleId}/receipt`),
  publicReceipt: (token: string) => get<Receipt>(`/v1/public/pos-receipts/${encodeURIComponent(token)}`),
  openSession: (registerId: string, openingFloat: string) => post<{ id: string }>("/v1/pos/sessions", { registerId, openingFloat }),
  movement: (sessionId: string, body: { kind: "CASH_IN" | "CASH_OUT" | "DRAWER_OPEN"; amount?: string; reason: string; approval?: Approval }) =>
    post<unknown>(`/v1/pos/sessions/${sessionId}/movements`, body),
  report: (sessionId: string) => get<SessionReport>(`/v1/pos/sessions/${sessionId}/report`),
  close: (sessionId: string, body: { countedCash: string; countedCard?: string; note?: string; language: string }) =>
    post<SessionReport>(`/v1/pos/sessions/${sessionId}/close`, body),
  customers: (q: string) => get<PosCustomer[]>("/v1/pos/customers", { q }),
  quickCustomer: (name: string, phone: string) => post<PosCustomer>("/v1/pos/customers", { name, phone }),
  held: (registerId: string) => get<HeldCart[]>("/v1/pos/held", { registerId }),
  hold: (registerId: string, label: string, cart: HeldCart["cart"]) => post<unknown>("/v1/pos/held", { registerId, label, cart }),
  recall: (id: string) => post<HeldCart>(`/v1/pos/held/${id}/recall`, {}),
  stock: (itemId: string) => get<{ warehouseId: string; name: string; nameAr: string | null; quantity: string }[]>(`/v1/pos/items/${itemId}/stock`),
  requestTransfer: (body: { itemId: string; fromWarehouseId: string; toWarehouseId: string; quantity: string }) => post<unknown>("/v1/pos/transfer-requests", body),
};

export function posErrorCode(error: unknown): string {
  if (error instanceof Error && error.name === "OfflineError") return "OFFLINE";
  if (!isAxiosError<{ error?: { code?: string } }>(error)) return "UNKNOWN";
  if (!error.response) return "OFFLINE";
  return error.response.data?.error?.code ?? "UNKNOWN";
}
