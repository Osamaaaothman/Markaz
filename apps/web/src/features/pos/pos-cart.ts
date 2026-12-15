// Pure cart and barcode logic for the till. Prices and totals are NOT computed here: the server's quote is
// the only source of money figures. Quantities are strings with at most 4 decimals, added as scaled integers.
export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  category: string | null;
  price: string;
  priceIncludesTax: boolean;
  taxRate: string;
  isFavourite: boolean;
  reorderPoint: string;
  barcodes: string[];
  isActive: boolean;
}

export interface BarcodeRule {
  prefix: string;
  itemDigits: number;
  valueDigits: number;
  decimals: number;
  value: "WEIGHT" | "PRICE";
}

export interface CartLine {
  itemId: string;
  quantity: string;
  discountPercent?: string;
  unitPriceOverride?: string;
}

const SCALE = 10_000;
const toUnits = (value: string): number => Math.round(Number(value) * SCALE);
const fromUnits = (units: number): string => String(units / SCALE);

export const isQuantity = (value: string): boolean => /^\d{1,7}(\.\d{1,4})?$/.test(value) && toUnits(value) > 0;
export const addQuantity = (a: string, b: string): string => fromUnits(toUnits(a) + toUnits(b));

// A repeated scan raises the quantity of the plain line; a discounted or repriced line is left alone.
export function addToCart(lines: readonly CartLine[], itemId: string, quantity = "1", unitPriceOverride?: string): CartLine[] {
  const index = lines.findIndex((l) => l.itemId === itemId && !l.discountPercent && l.unitPriceOverride === unitPriceOverride);
  if (index < 0) return [...lines, { itemId, quantity, ...(unitPriceOverride ? { unitPriceOverride } : {}) }];
  return lines.map((l, i) => (i === index ? { ...l, quantity: addQuantity(l.quantity, quantity) } : l));
}

function validCheckDigit(code: string): boolean {
  let sum = 0;
  for (let i = code.length - 2, weight = 3; i >= 0; i -= 1, weight = 4 - weight) sum += Number(code[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

export interface Scan {
  item: CatalogItem;
  quantity: string;
  unitPriceOverride?: string;
}

// Exact barcode or item code first, then a scale label (prefix + item code + weight or price + check digit).
export function matchScan(code: string, items: readonly CatalogItem[], rules: readonly BarcodeRule[]): Scan | null {
  const text = code.trim();
  if (!text) return null;
  const exact = items.find((i) => i.isActive && (i.barcodes.includes(text) || i.code.toLowerCase() === text.toLowerCase()));
  if (exact) return { item: exact, quantity: "1" };
  if (!/^\d+$/.test(text)) return null;
  for (const rule of rules) {
    if (text.length !== rule.prefix.length + rule.itemDigits + rule.valueDigits + 1 || !text.startsWith(rule.prefix) || !validCheckDigit(text)) continue;
    const valueStart = rule.prefix.length + rule.itemDigits;
    const itemCode = text.slice(rule.prefix.length, valueStart);
    const amount = Number(text.slice(valueStart, valueStart + rule.valueDigits)) / 10 ** rule.decimals;
    const item = items.find((i) => i.isActive && (i.code === itemCode || i.code === String(Number(itemCode)) || i.barcodes.includes(itemCode)));
    if (!item || amount <= 0) return null;
    // A price label sells one pack at the printed price.
    return rule.value === "WEIGHT"
      ? { item, quantity: String(amount) }
      : { item, quantity: "1", unitPriceOverride: amount.toFixed(rule.decimals) };
  }
  return null;
}

export function searchItems(items: readonly CatalogItem[], query: string, category: string | null): CatalogItem[] {
  const term = query.trim().toLowerCase();
  return items.filter((item) => {
    if (!item.isActive) return false;
    if (term) return [item.code, item.name, item.nameAr ?? "", ...item.barcodes].some((v) => v.toLowerCase().includes(term));
    if (category === "*favourites") return item.isFavourite;
    return category === null || item.category === category;
  });
}
