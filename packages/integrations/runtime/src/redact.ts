// Masks secrets and personal data before anything reaches a log.
const SENSITIVE_KEY = /(authorization|api[-_]?key|token|secret|password|passphrase|cookie|card|cvc|phone|mobile|recipient|^to$|iban)/i;
const MASK = "[redacted]";

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return MASK;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SENSITIVE_KEY.test(key) ? MASK : redact(item, depth + 1)]));
}

export function redactText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, `$1 ${MASK}`)
    .replace(/\b[a-z]{2}_(test|live)_[A-Za-z0-9]+/g, MASK)
    .replace(/\+?\d{9,15}\b/g, MASK);
}

// Vendors such as SPL put the key in the query string.
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_KEY.test(key)) parsed.searchParams.set(key, "redacted");
    }
    return parsed.toString();
  } catch {
    return MASK;
  }
}
