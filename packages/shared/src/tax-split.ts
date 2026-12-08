import { Decimal } from "decimal.js";
import { Money } from "./money.js";

export const EXPENSE_TAX_MODES = ["NONE", "INCLUSIVE", "EXCLUSIVE"] as const;
export type ExpenseTaxMode = (typeof EXPENSE_TAX_MODES)[number];

export interface TaxSplit {
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
}

// Splits the amount typed on a cash expense line into net, VAT and total paid. Used by the posting
// service and the form preview, so the two can never disagree.
// REVIEW: VAT is rounded half-up to the currency's minor unit per line (money leaves the cash box in
// halalas). Net is never recomputed from the rounded tax, so net + tax = gross exactly.
export function splitTax(entered: string, ratePercent: string, mode: ExpenseTaxMode, currency: string): TaxSplit {
  const amount = new Decimal(entered);
  const rate = new Decimal(mode === "NONE" ? 0 : ratePercent);
  const raw = amount.times(rate).dividedBy(mode === "INCLUSIVE" ? rate.plus(100) : 100);
  const tax = new Decimal(Money.of(raw.toFixed(), currency).round().toDecimalString());
  const net = mode === "INCLUSIVE" ? amount.minus(tax) : amount;
  return { net: net.toFixed(4), tax: tax.toFixed(4), gross: net.plus(tax).toFixed(4) };
}
