import type { SalesLineInput } from "./sales-lines.js";

export interface SalesInvoiceLineInput extends SalesLineInput {
  // Required with an item: the warehouse the goods leave.
  readonly warehouseId?: string | undefined;
  readonly salesOrderLineId?: string | undefined;
  readonly goodsDeliveryNoteId?: string | undefined;
  // Post this line's revenue to its own account instead of the mapped default.
  readonly revenueAccountId?: string | undefined;
}

export interface CreateSalesInvoiceInput {
  readonly creditOverrideReason?: string | undefined;
  readonly customerId: string;
  // Automated approval must not silently turn a stock shortage into a provisional posting.
  readonly requireStockOnHand?: boolean;
  readonly goodsDeliveryNoteId?: string | undefined;
  readonly invoiceDate: Date;
  readonly actualDeliveryDate?: Date | undefined;
  readonly dueDate?: Date | undefined;
  readonly notes?: string | undefined;
  readonly lines: readonly SalesInvoiceLineInput[];
  // Required only when the company has more than one active ZATCA issuing unit (EgsUnit);
  // omit it otherwise (docs/01-OPEN-DECISIONS.md).
  readonly egsUnitId?: string | undefined;
  // UNCL4461 payment means code ZATCA requires on every document (10=cash, 42=bank transfer,
  // 48=card). Omitted = "42", the schema default.
  readonly paymentMeansCode?: string | undefined;
}
