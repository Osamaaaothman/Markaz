import { z } from "zod";

type InputShape = z.core.JSONSchema.JSONSchema;

// Use the public Zod input schema, including the schemas of optional and
// defaulted fields. No tool code, transforms or defaults run to infer types.
const shapes = new WeakMap<z.ZodType, InputShape>();
const isoDate = z.iso.date();
const datePattern = /^\d{4}-\d{2}-\d{2}$/.source;
// Only the ERP's decimal contracts qualify. A digit-only regex on e.g. a
// national ID, commercial registration or postal code is never an amount.
const decimals = new Set([
  /^\d{1,15}(\.\d{1,4})?$/.source,
  /^\d{1,15}(?:\.\d{1,4})?$/.source,
  /^(?=.*[1-9])\d{1,15}(?:\.\d{1,4})?$/.source,
]);

function digits(text: string): string {
  return text.trim().replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) % 16));
}

function amount(value: unknown): unknown {
  // JSON numbers have already lost any original fractional precision.
  // Never use Number, parseFloat or toFixed to repair a monetary string.
  if (typeof value === "number") {
    const printed = String(value);
    // Accept the exact JSON representation only. No rounding or exponent
    // expansion, and leave precision-sensitive figures to string validation.
    return !Object.is(value, -0) && /^\d{1,15}(?:\.\d{1,4})?$/u.test(printed) &&
      printed.replace(".", "").length <= 15 ? printed : value;
  }
  if (typeof value !== "string") return value;
  let text = digits(value).replace(/٫/gu, ".");
  if (/^[1-9]\d{0,2}([,٬])\d{3}(?:\1\d{3})*(?:\.\d{1,4})?$/u.test(text)) {
    text = text.replace(/[,٬]/gu, "");
  }
  return /^\d{1,15}(?:\.\d{1,4})?$/u.test(text) ? text : value;
}

function normalize(shape: InputShape | boolean | undefined, value: unknown): unknown {
  if (!shape || typeof shape !== "object" || value == null ||
    (typeof value === "string" && value.startsWith("$ref:"))) return value;
  if (shape.anyOf) {
    // Nullable is unambiguous. Never select a branch of a real union.
    const options = shape.anyOf.filter((entry) => entry.type !== "null");
    return options.length === 1 ? normalize(options[0], value) : value;
  }
  if (shape.type === "object" && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, field]) => {
      const child = shape.properties && Object.hasOwn(shape.properties, key) ? shape.properties[key] : undefined;
      return [key, normalize(child, field)];
    }));
  }
  const items = shape.items;
  if (shape.type === "array" && Array.isArray(value) && items && !Array.isArray(items)) {
    return value.map((entry) => normalize(items, entry));
  }
  if (shape.type === "string" && shape.pattern && decimals.has(shape.pattern)) return amount(value);
  if (typeof value !== "string") return value;
  if (shape.type === "string" && (shape.format === "date" || shape.pattern === datePattern)) {
    const date = digits(value).replace(/[,،.]$/u, "");
    return isoDate.safeParse(date).success ? date : value;
  }
  if (shape.type === "integer") {
    const text = digits(value);
    if (/^(?:0|-?[1-9]\d{0,15})$/u.test(text) && Number.isSafeInteger(Number(text))) return Number(text);
  }
  if (shape.type === "boolean" && (value === "true" || value === "false")) return value === "true";
  return value;
}

/** Repair only lossless model formatting. The normal tool validation still
 * checks required fields, ranges, references and business rules afterwards. */
export function normalizeToolArgs(schema: z.ZodType, raw: Record<string, unknown>): Record<string, unknown> {
  let shape = shapes.get(schema);
  if (!shape) {
    shape = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
    shapes.set(schema, shape);
  }
  return normalize(shape, raw) as Record<string, unknown>;
}
