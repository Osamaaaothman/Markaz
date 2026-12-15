import { Prisma } from "@erp/db";
import { priceCart, shopTime, type PosItemPrice, type Promotion } from "./pos-pricing.js";

const d = (v: string | number): Prisma.Decimal => new Prisma.Decimal(v);
const item = (price: string, includesTax = true): PosItemPrice => ({
  itemId: "a",
  code: "A",
  name: "Item A",
  nameAr: null,
  category: "snacks",
  price: d(price),
  priceIncludesTax: includesTax,
  taxCodeId: "vat",
  taxRate: d(15),
});
const prices = (p: PosItemPrice): Map<string, PosItemPrice> => new Map([[p.itemId, p]]);
const noon = shopTime(new Date("2026-12-08T09:00:00Z"), "Asia/Riyadh");
const promo = (over: Partial<Promotion>): Promotion => ({
  id: "p",
  kind: "PERCENT",
  itemId: "a",
  category: null,
  value: d(10),
  buyQuantity: 0,
  freeQuantity: 0,
  startsOn: null,
  endsOn: null,
  weekdays: [],
  startMinute: null,
  endMinute: null,
  ...over,
});

describe("POS pricing", () => {
  it("takes VAT out of a tax-inclusive shelf price", () => {
    const quote = priceCart([{ itemId: "a", quantity: "2" }], prices(item("11.50")), [], noon);
    expect(quote).toMatchObject({ net: "20.0000", tax: "3.0000", gross: "23.0000", payable: "23.00" });
  });

  it("collects the shelf price when four decimals leave a fraction of a halala", () => {
    const quote = priceCart([{ itemId: "a", quantity: "1" }], prices(item("10")), [], noon);
    expect(quote.gross).toBe("10.0001");
    expect(quote.payable).toBe("10.00");
  });

  it("applies the better of an offer and a manual discount, never both", () => {
    const quote = priceCart([{ itemId: "a", quantity: "1", discountPercent: "5" }], prices(item("100", false)), [promo({})], noon);
    expect(quote.lines[0]).toMatchObject({ unitPrice: "90.0000", promotionId: "p" });
    expect(quote.manualDiscountPercent).toBe("0.0000");
  });

  it("gives the free unit of buy 2 get 1", () => {
    const quote = priceCart([{ itemId: "a", quantity: "3" }], prices(item("10", false)), [promo({ kind: "BUY_X_GET_Y", buyQuantity: 2, freeQuantity: 1 })], noon);
    // The invoice carries one unit price at four decimals (20 / 3 = 6.6667); the customer still pays 23.00.
    expect(quote.net).toBe("20.0001");
    expect(quote.payable).toBe("23.00");
  });

  it("prices a bundle of three", () => {
    const quote = priceCart([{ itemId: "a", quantity: "3" }], prices(item("10", false)), [promo({ kind: "BUNDLE_PRICE", buyQuantity: 3, value: d(25) })], noon);
    expect(quote.discount).not.toBe("0.0000");
    expect(Number(quote.net)).toBeCloseTo(25, 2);
  });

  it("applies an invoice discount and reports it as manual", () => {
    const quote = priceCart([{ itemId: "a", quantity: "1" }], prices(item("100", false)), [], noon, "20");
    expect(quote.net).toBe("80.0000");
    expect(quote.manualDiscountPercent).toBe("20.0000");
  });

  it("ignores an offer outside its hours (Riyadh time)", () => {
    const quote = priceCart([{ itemId: "a", quantity: "1" }], prices(item("100", false)), [promo({ startMinute: 18 * 60 })], noon);
    expect(quote.net).toBe("100.0000");
    expect(noon).toEqual({ date: "2026-12-08", weekday: 2, minute: 12 * 60 });
  });

  it("refuses an item with no price and a zero quantity", () => {
    expect(() => priceCart([{ itemId: "x", quantity: "1" }], prices(item("1")), [], noon)).toThrow("no selling price");
    expect(() => priceCart([{ itemId: "a", quantity: "0" }], prices(item("1")), [], noon)).toThrow("positive");
  });
});
