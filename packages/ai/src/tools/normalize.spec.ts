import { z } from "zod";
import { normalizeToolArgs } from "./normalize.js";

const decimal = z.string().regex(/^\d{1,15}(\.\d{1,4})?$/);
const invoice = z.object({
  supplierId: z.string(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.iso.date().optional(),
  lines: z.array(z.object({ quantity: decimal, unitPrice: decimal.describe("Excluding VAT"), itemCode: z.string() })),
  documentTotals: z.object({ net: decimal, tax: decimal.nullable() }).optional(),
  acceptPriceVariance: z.boolean().optional(),
});

describe("normalizeToolArgs", () => {
  it("normalizes nested tool inputs without modifying the retained model history or references", () => {
    const raw = {
      supplierId: "$ref:c1.id",
      invoiceDate: " ٢٠٢٦-١٢-١٩، ", dueDate: "2027-01-01,",
      lines: [{ quantity: 3, unitPrice: "۱٬۲۳۴٬۵۶۷٫۰۲۰۰", itemCode: "٠٠٢٣" }, { quantity: "٢", unitPrice: "7,500.0010", itemCode: "$ref:c2.code" }],
      documentTotals: { net: "123456789012345.0123", tax: null },
      acceptPriceVariance: "false",
    };
    const saved = structuredClone(raw);
    const output = normalizeToolArgs(invoice, raw);
    expect(output).toEqual({
      supplierId: "$ref:c1.id",
      invoiceDate: "2026-12-19", dueDate: "2027-01-01",
      lines: [{ quantity: "3", unitPrice: "1234567.0200", itemCode: "٠٠٢٣" }, { quantity: "2", unitPrice: "7500.0010", itemCode: "$ref:c2.code" }],
      documentTotals: { net: "123456789012345.0123", tax: null },
      acceptPriceVariance: false,
    });
    expect(invoice.safeParse(output).success).toBe(true);
    expect(raw).toEqual(saved);
  });

  it("leaves identifiers, arbitrary strings, actual references, unknown keys and unions intact", () => {
    const schema = z.object({
      name: z.string(), postalCode: z.string().regex(/^\d{5}$/), nationalId: z.string().regex(/^[12]\d{9}$/),
      amount: z.string(), price: z.union([decimal, z.string()]), notes: z.string(), unitPrice: decimal,
      nested: z.object({ amount: decimal }),
    });
    const raw = {
      name: " ٠١٢ ", postalCode: 12345, nationalId: 1234567890, amount: 100, price: "2,000",
      notes: "2026-12-10,", unitPrice: "$ref:c3.total", nested: "$ref:c8.lines", gross: "١٠٠٫٣٠",
    };
    expect(normalizeToolArgs(schema, raw)).toEqual(raw);
    expect(schema.safeParse(normalizeToolArgs(schema, raw)).success).toBe(false);
  });

  it.each([1.125, 550.50, 0.0001, 12.34])("accepts representable decimal arguments %p", value => {
    expect(normalizeToolArgs(z.object({ amount: decimal }), { amount: value })).toEqual({ amount: String(value) });
  });

  it.each([0.1 + 0.2, 0.00001, 123456789012.1234, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 1000000000000000, "1e3", "1,50", "0,123", "12,00,000", "1,234٬567", "2.34567", "2 000", "10 SAR", "1,000.00001"])(
    "never rounds, truncates or guesses the amount %p", (value) => {
      const schema = z.object({ amount: decimal });
      const output = normalizeToolArgs(schema, { amount: value });
      expect(output["amount"]).toBe(value);
      expect(schema.safeParse(output).success).toBe(false);
    },
  );

  it("uses actual scalar types without inventing defaults or treating arbitrary text as true", () => {
    const schema = z.object({ limit: z.number().int().min(1).max(25).default(10), flag: z.boolean().default(false), name: z.string().optional() });
    expect(normalizeToolArgs(schema, {})).toEqual({});
    expect(normalizeToolArgs(schema, { limit: "٢٥", flag: "true", name: "false" })).toEqual({ limit: 25, flag: true, name: "false" });
    for (const flag of ["yes", "no", "FALSE", "1", 1, 0, null]) expect(normalizeToolArgs(schema, { flag })).toEqual({ flag });
    for (const limit of ["1.5", "001", "9e2", "9007199254740993"]) expect(normalizeToolArgs(schema, { limit })).toEqual({ limit });
    expect(schema.safeParse(normalizeToolArgs(schema, { limit: "26" })).success).toBe(false);
  });

  it("checks calendar validity and keeps partial dates or malformed dates for rejection", () => {
    const schema = z.object({ day: z.iso.date() });
    expect(normalizeToolArgs(schema, { day: "2024-02-29." })).toEqual({ day: "2024-02-29" });
    for (const day of ["2025-02-29,", "2026-01-01,,", "20/12/2026", "today", "١٤٤٨-٠٠-٣٠"]) {
      expect(normalizeToolArgs(schema, { day })).toEqual({ day });
    }
  });
});
