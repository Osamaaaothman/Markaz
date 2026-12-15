export type PosErrorCode =
  | "NOT_FOUND"
  | "REGISTER_INVALID"
  | "ACCOUNT_INVALID"
  | "CARD_NOT_CONFIGURED"
  | "NOT_YOUR_REGISTER"
  | "SESSION_ALREADY_OPEN"
  | "SESSION_NOT_OPEN"
  | "NOT_YOUR_SESSION"
  | "ITEM_NOT_FOR_SALE"
  | "INVALID_QUANTITY"
  | "PRICE_CHANGED"
  | "PAYMENT_MISMATCH"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_REJECTED"
  | "NOTE_REQUIRED"
  | "NOT_A_POS_SALE"
  | "NO_OPEN_PERIOD"
  | "INVALID_AMOUNT"
  | "DUPLICATE";

export class PosError extends Error {
  constructor(
    readonly code: PosErrorCode,
    message: string,
    readonly lineNumber?: number,
  ) {
    super(message);
    this.name = "PosError";
  }
}

export interface PosActor {
  readonly id: string;
  readonly companyId: string;
}
