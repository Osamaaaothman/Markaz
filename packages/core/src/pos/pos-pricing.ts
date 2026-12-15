import { Prisma } from "@erp/db";
import type { TransactionClient } from "../contracts.js";
import { expenseLineMath } from "../purchasing/supplier-invoice.util.js";
import { PosError } from "./pos-errors.js";

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);
const round4 = (v: Prisma.Decimal): Prisma.Decimal => v.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

// What the customer is asked to pay: the total at the currency's two decimals (ADR-0006 §5).
export const payableOf = (gross: Prisma.Decimal): Prisma.Decimal => gross.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface PosItemPrice {
  readonly itemId: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly category: string | null;
  readonly price: Prisma.Decimal;
  readonly priceIncludesTax: boolean;
  readonly taxCodeId: string;
  readonly taxRate: Prisma.Decimal;
}

// The seam price lists plug into: given items (and later a customer), what does each cost now.
export interface PosPriceProvider {
  prices(
    tx: TransactionClient,
    companyId: string,
    itemIds: readonly string[],
    context: { readonly customerId: string | null; readonly at: Date },
  ): Promise<Map<string, PosItemPrice>>;
}

export class BasePriceProvider implements PosPriceProvider {
  async prices(tx: TransactionClient, companyId: string, itemIds: readonly string[]): Promise<Map<string, PosItemPrice>> {
    const ids = [...new Set(itemIds)];
    const [items, profiles] = await Promise.all([
      tx.item.findMany({ where: { companyId, id: { in: ids }, isActive: true } }),
      tx.itemSalesProfile.findMany({ where: { companyId, itemId: { in: ids } } }),
    ]);
    const taxes = await tx.taxCode.findMany({
      where: { companyId, isActive: true, id: { in: profiles.map((p) => p.taxCodeId) } },
    });
    const taxById = new Map(taxes.map((t) => [t.id, t]));
    const profileById = new Map(profiles.map((p) => [p.itemId, p]));
    const result = new Map<string, PosItemPrice>();
    for (const item of items) {
      const profile = profileById.get(item.id);
      const tax = profile ? taxById.get(profile.taxCodeId) : undefined;
      if (!profile || !tax) continue;
      result.set(item.id, {
        itemId: item.id,
        code: item.code,
        name: item.name,
        nameAr: item.nameAr,
        category: profile.category,
        price: profile.price,
        priceIncludesTax: profile.priceIncludesTax,
        taxCodeId: tax.id,
        taxRate: tax.rate,
      });
    }
    return result;
  }
}

export type PromotionKind = "PERCENT" | "AMOUNT" | "BUY_X_GET_Y" | "BUNDLE_PRICE";

export interface Promotion {
  readonly id: string;
  readonly kind: PromotionKind;
  readonly itemId: string | null;
  readonly category: string | null;
  readonly value: Prisma.Decimal;
  readonly buyQuantity: number;
  readonly freeQuantity: number;
  readonly startsOn: Date | null;
  readonly endsOn: Date | null;
  readonly weekdays: readonly number[];
  readonly startMinute: number | null;
  readonly endMinute: number | null;
}

// "Now" in the company's own calendar: offers are written in shop time.
export interface ShopTime {
  readonly date: string; // YYYY-MM-DD
  readonly weekday: number; // 0 = Sunday
  readonly minute: number; // minutes after midnight
}

export function shopTime(at: Date, timeZone: string): ShopTime {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  return {
    date,
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    minute: Number(part("hour")) * 60 + Number(part("minute")),
  };
}

export function isRunning(promotion: Promotion, now: ShopTime): boolean {
  const day = (d: Date): string => d.toISOString().slice(0, 10);
  if (promotion.startsOn && now.date < day(promotion.startsOn)) return false;
  if (promotion.endsOn && now.date > day(promotion.endsOn)) return false;
  if (promotion.weekdays.length > 0 && !promotion.weekdays.includes(now.weekday)) return false;
  if (promotion.startMinute !== null && now.minute < promotion.startMinute) return false;
  if (promotion.endMinute !== null && now.minute >= promotion.endMinute) return false;
  return true;
}

export interface CartLine {
  readonly itemId: string;
  readonly quantity: string;
  // A manual discount, percent of the line.
  readonly discountPercent?: string | undefined;
  // Replaces the list price, in the same tax-inclusive or exclusive sense. Needs approval.
  readonly unitPriceOverride?: string | undefined;
}

export interface QuoteLine {
  readonly itemId: string;
  readonly description: string;
  readonly nameAr: string | null;
  readonly category: string | null;
  readonly quantity: string;
  readonly listPrice: string;
  readonly unitPrice: string; // what goes on the invoice: net of tax and discounts
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
  readonly discount: string;
  readonly taxCodeId: string;
  readonly promotionId: string | null;
}

export interface Quote {
  readonly lines: readonly QuoteLine[];
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
  readonly payable: string;
  readonly discount: string;
  // The largest manual reduction, compared with the register's limit.
  readonly manualDiscountPercent: string;
  readonly hasPriceOverride: boolean;
}

function percent(value: string | undefined): Prisma.Decimal {
  const result = new Prisma.Decimal(value ?? "0");
  if (result.isNegative() || result.greaterThan(HUNDRED)) throw new PosError("INVALID_AMOUNT", "A discount is between 0 and 100 percent");
  return result;
}

function promotionDiscount(promotion: Promotion, quantity: Prisma.Decimal, unitNet: Prisma.Decimal, netOf: (v: Prisma.Decimal) => Prisma.Decimal): Prisma.Decimal {
  const lineNet = unitNet.times(quantity);
  switch (promotion.kind) {
    case "PERCENT":
      return lineNet.times(Prisma.Decimal.min(promotion.value, HUNDRED)).div(HUNDRED);
    case "AMOUNT":
      return Prisma.Decimal.min(netOf(promotion.value).times(quantity), lineNet);
    case "BUY_X_GET_Y": {
      const size = promotion.buyQuantity + promotion.freeQuantity;
      if (promotion.buyQuantity <= 0 || promotion.freeQuantity <= 0) return ZERO;
      return unitNet.times(quantity.div(size).floor().times(promotion.freeQuantity));
    }
    case "BUNDLE_PRICE": {
      if (promotion.buyQuantity <= 0) return ZERO;
      const saving = unitNet.times(promotion.buyQuantity).minus(netOf(promotion.value));
      return saving.greaterThan(0) ? saving.times(quantity.div(promotion.buyQuantity).floor()) : ZERO;
    }
  }
}

// The one place a till amount is worked out. Line net and tax use the same expenseLineMath as every
// sales invoice, so a quote and the invoice it becomes cannot differ.
export function priceCart(
  cart: readonly CartLine[],
  prices: ReadonlyMap<string, PosItemPrice>,
  promotions: readonly Promotion[],
  now: ShopTime,
  invoiceDiscountPercent?: string,
): Quote {
  if (cart.length === 0) throw new PosError("INVALID_QUANTITY", "The cart is empty");
  const overall = percent(invoiceDiscountPercent);
  const running = promotions.filter((p) => isRunning(p, now));
  let maxManual = ZERO;
  let hasPriceOverride = false;

  const lines = cart.map((line, index): QuoteLine => {
    const price = prices.get(line.itemId);
    if (!price) throw new PosError("ITEM_NOT_FOR_SALE", "An item has no selling price or tax code", index + 1);
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.greaterThan(0) || quantity.decimalPlaces() > 4) throw new PosError("INVALID_QUANTITY", "A quantity must be positive", index + 1);

    const netOf = (amount: Prisma.Decimal): Prisma.Decimal =>
      price.priceIncludesTax ? round4(amount.times(HUNDRED).div(HUNDRED.plus(price.taxRate))) : amount;
    const override = line.unitPriceOverride === undefined ? null : new Prisma.Decimal(line.unitPriceOverride);
    if (override?.isNegative()) throw new PosError("INVALID_AMOUNT", "A price cannot be negative", index + 1);
    hasPriceOverride ||= override !== null && !override.equals(price.price);
    const unitNet = netOf(override ?? price.price);
    const lineNet = unitNet.times(quantity);

    const manualPercent = percent(line.discountPercent);
    const manual = lineNet.times(manualPercent).div(HUNDRED);
    let best: { id: string | null; amount: Prisma.Decimal } = { id: null, amount: manual };
    for (const promotion of running) {
      const applies =
        promotion.itemId === line.itemId ||
        (promotion.itemId === null && (promotion.category === null || promotion.category === price.category));
      if (!applies) continue;
      const amount = promotionDiscount(promotion, quantity, unitNet, netOf);
      // The better of the offer and the cashier's discount: they never add up by accident.
      if (amount.greaterThan(best.amount)) best = { id: promotion.id, amount };
    }
    if (best.id === null && manualPercent.greaterThan(maxManual)) maxManual = manualPercent;

    const discounted = lineNet.minus(best.amount).times(HUNDRED.minus(overall)).div(HUNDRED);
    const unitPrice = round4(discounted.div(quantity));
    const math = expenseLineMath(quantity, unitPrice, price.taxRate);
    return {
      itemId: line.itemId,
      description: price.name,
      nameAr: price.nameAr,
      category: price.category,
      quantity: quantity.toFixed(4),
      listPrice: (override ?? price.price).toFixed(4),
      unitPrice: unitPrice.toFixed(4),
      net: math.net.toFixed(4),
      tax: math.tax.toFixed(4),
      gross: math.net.plus(math.tax).toFixed(4),
      discount: Prisma.Decimal.max(round4(netOf(price.price).times(quantity)).minus(math.net), ZERO).toFixed(4),
      taxCodeId: price.taxCodeId,
      promotionId: best.id,
    };
  });

  const sum = (pick: (l: QuoteLine) => string): Prisma.Decimal => lines.reduce((acc, l) => acc.plus(pick(l)), ZERO);
  const net = sum((l) => l.net);
  const tax = sum((l) => l.tax);
  const gross = net.plus(tax);
  return {
    lines,
    net: net.toFixed(4),
    tax: tax.toFixed(4),
    gross: gross.toFixed(4),
    payable: payableOf(gross).toFixed(2),
    discount: sum((l) => l.discount).toFixed(4),
    manualDiscountPercent: Prisma.Decimal.max(maxManual, overall).toFixed(4),
    hasPriceOverride,
  };
}
