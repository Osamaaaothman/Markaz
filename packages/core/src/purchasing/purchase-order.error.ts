export class PurchaseOrderError extends Error {
  constructor(
    readonly code:
      | "EMPTY_ORDER"
      | "SUPPLIER_NOT_FOUND"
      | "WAREHOUSE_NOT_FOUND"
      | "ITEM_NOT_FOUND"
      | "TAX_CODE_NOT_FOUND"
      | "ORDER_NOT_FOUND"
      | "REQUEST_NOT_FOUND"
      | "REQUEST_NOT_ACCEPTED"
      | "REQUEST_LINE_MISMATCH"
      | "OVER_APPROVED_QUANTITY"
      | "NOT_PENDING_APPROVAL"
      | "NOT_CANCELLABLE",
    message: string,
  ) {
    super(message);
    this.name = "PurchaseOrderError";
  }
}
