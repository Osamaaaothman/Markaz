import { Prisma } from "@erp/db";

// Scale labels print the item code and a weight or price inside an EAN-13 (usually prefix 2x).
export interface BarcodeRule {
  readonly prefix: string;
  readonly itemDigits: number;
  readonly valueDigits: number;
  readonly decimals: number;
  readonly value: "WEIGHT" | "PRICE";
}

export interface EmbeddedBarcode {
  readonly itemCode: string;
  readonly value: "WEIGHT" | "PRICE";
  readonly amount: string;
}

// The scanned code is prefix + item code + value + one check digit.
export function parseEmbeddedBarcode(code: string, rules: readonly BarcodeRule[]): EmbeddedBarcode | null {
  if (!/^\d+$/.test(code)) return null;
  for (const rule of rules) {
    const length = rule.prefix.length + rule.itemDigits + rule.valueDigits + 1;
    if (code.length !== length || !code.startsWith(rule.prefix) || !hasValidCheckDigit(code)) continue;
    const itemStart = rule.prefix.length;
    const valueStart = itemStart + rule.itemDigits;
    const amount = new Prisma.Decimal(code.slice(valueStart, valueStart + rule.valueDigits)).div(
      new Prisma.Decimal(10).pow(rule.decimals),
    );
    if (amount.isZero()) return null;
    return { itemCode: code.slice(itemStart, valueStart), value: rule.value, amount: amount.toFixed(rule.decimals) };
  }
  return null;
}

// GS1 mod-10, valid for EAN-8, UPC-A and EAN-13.
export function hasValidCheckDigit(code: string): boolean {
  let sum = 0;
  for (let i = code.length - 2, weight = 3; i >= 0; i -= 1, weight = 4 - weight) sum += Number(code[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}
