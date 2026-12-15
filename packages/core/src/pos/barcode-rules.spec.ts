import { hasValidCheckDigit, parseEmbeddedBarcode, type BarcodeRule } from "./barcode-rules.js";

const weight: BarcodeRule = { prefix: "21", itemDigits: 5, valueDigits: 5, decimals: 3, value: "WEIGHT" };
const price: BarcodeRule = { prefix: "23", itemDigits: 5, valueDigits: 5, decimals: 2, value: "PRICE" };

function withCheckDigit(body: string): string {
  for (let d = 0; d <= 9; d += 1) if (hasValidCheckDigit(`${body}${d}`)) return `${body}${d}`;
  throw new Error("no check digit");
}

describe("embedded barcodes", () => {
  it("accepts a known EAN-13 and refuses a damaged one", () => {
    expect(hasValidCheckDigit("4006381333931")).toBe(true);
    expect(hasValidCheckDigit("4006381333932")).toBe(false);
  });

  it("reads a weight label", () => {
    expect(parseEmbeddedBarcode(withCheckDigit("210012301250"), [weight, price])).toEqual({
      itemCode: "00123",
      value: "WEIGHT",
      amount: "1.250",
    });
  });

  it("reads a price label", () => {
    expect(parseEmbeddedBarcode(withCheckDigit("230004501999"), [weight, price])).toEqual({
      itemCode: "00045",
      value: "PRICE",
      amount: "19.99",
    });
  });

  it("ignores ordinary barcodes, wrong check digits and a zero value", () => {
    expect(parseEmbeddedBarcode("4006381333931", [weight])).toBeNull();
    const good = withCheckDigit("210012301250");
    const bad = good.slice(0, 12) + ((Number(good[12]) + 1) % 10);
    expect(parseEmbeddedBarcode(bad, [weight])).toBeNull();
    expect(parseEmbeddedBarcode(withCheckDigit("210012300000"), [weight])).toBeNull();
    expect(parseEmbeddedBarcode("ABC", [weight])).toBeNull();
  });
});
