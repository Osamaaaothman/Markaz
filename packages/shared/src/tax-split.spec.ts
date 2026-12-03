import { splitTax } from "./tax-split.js";

describe("splitTax", () => {
  it("takes VAT out of an inclusive amount without losing a halala", () => {
    expect(splitTax("115", "15", "INCLUSIVE", "SAR")).toEqual({ net: "100.0000", tax: "15.0000", gross: "115.0000" });
    expect(splitTax("100", "15", "INCLUSIVE", "SAR")).toEqual({ net: "86.9600", tax: "13.0400", gross: "100.0000" });
  });

  it("adds VAT on top of an exclusive amount, rounded half-up to the minor unit", () => {
    expect(splitTax("10.30", "15", "EXCLUSIVE", "SAR")).toEqual({ net: "10.3000", tax: "1.5500", gross: "11.8500" });
    expect(splitTax("10.333", "5", "EXCLUSIVE", "KWD")).toEqual({ net: "10.3330", tax: "0.5170", gross: "10.8500" });
  });

  it("ignores the rate when the line has no tax", () => {
    expect(splitTax("50.5", "15", "NONE", "SAR")).toEqual({ net: "50.5000", tax: "0.0000", gross: "50.5000" });
  });
});
