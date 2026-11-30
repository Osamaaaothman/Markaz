// Quantities are decimal strings with up to four decimals ("80.0000"). They are compared as
// integers scaled by 10,000 — never through Number/parseFloat, whose rounding would let a
// fraction slip past a limit.

export const QUANTITY_SCALE = 10_000n;

const DECIMAL = /^(\d{1,15})(?:\.(\d{1,4}))?$/;

// A decimal quantity as an integer scaled by 10,000, or null when it is not a valid decimal.
export function parseQuantity(value: string): bigint | null {
  const match = DECIMAL.exec(value.trim());
  if (!match) return null;
  const whole = match[1] ?? "0";
  const fraction = (match[2] ?? "").padEnd(4, "0");
  return BigInt(whole) * QUANTITY_SCALE + BigInt(fraction === "" ? "0" : fraction);
}

// The same quantity as plain text with its decimal padding removed: "80.0000" -> "80", "0.0500" -> "0.05".
export function trimQuantity(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

export interface RequestLineForOrderInput {
  readonly id: string;
  readonly itemId: string;
  readonly remainingQuantity: string;
}

export interface RequestLineForOrder {
  readonly itemId: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxCodeId: string;
  readonly purchaseRequestLineId: string;
}

// Copy only what can still be ordered from an accepted request; prices are deliberately left for the buyer.
export function requestLinesForOrder(
  lines: readonly RequestLineForOrderInput[],
  taxCodeId: string,
): RequestLineForOrder[] {
  return lines.flatMap((line) => {
    const remaining = parseQuantity(line.remainingQuantity);
    if (remaining === null || remaining <= 0n) return [];
    return [
      {
        itemId: line.itemId,
        quantity: trimQuantity(line.remainingQuantity),
        unitPrice: "",
        taxCodeId,
        purchaseRequestLineId: line.id,
      },
    ];
  });
}

export type ApprovalIssue = "notNumber" | "overRequested" | "nothingApproved" | null;

export interface ApprovalRow {
  readonly requested: string;
  readonly approved: string;
}

// Why an approval cannot be saved, or null when it can: every value a valid decimal from zero up to what
// was requested, and at least one above zero.
export function approvalIssue(rows: readonly ApprovalRow[]): ApprovalIssue {
  let anyApproved = false;
  for (const row of rows) {
    const approved = parseQuantity(row.approved);
    const requested = parseQuantity(row.requested);
    if (approved === null || requested === null) return "notNumber";
    if (approved < 0n) return "notNumber";
    if (approved > requested) return "overRequested";
    if (approved > 0n) anyApproved = true;
  }
  return anyApproved ? null : "nothingApproved";
}

export interface LinkedOrderLine {
  readonly purchaseRequestLineId?: string | undefined;
  readonly quantity: string;
}

// True when the rows linked to one request line add up to more than that line's remaining quantity.
export function linkedQuantitiesExceedRemaining(
  rows: readonly LinkedOrderLine[],
  remainingByLineId: ReadonlyMap<string, string>,
): boolean {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    const lineId = row.purchaseRequestLineId;
    if (lineId === undefined || lineId === "") continue;
    const quantity = parseQuantity(row.quantity);
    if (quantity === null) continue;
    totals.set(lineId, (totals.get(lineId) ?? 0n) + quantity);
  }
  for (const [lineId, total] of totals) {
    const remaining = remainingByLineId.get(lineId);
    if (remaining === undefined) continue;
    const limit = parseQuantity(remaining);
    if (limit !== null && total > limit) return true;
  }
  return false;
}
