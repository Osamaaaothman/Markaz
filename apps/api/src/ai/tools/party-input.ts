import { z } from "zod";

function normalize(text: string): string {
  return text.normalize("NFKC").replace(/[\u064B-\u065F\u0640]/gu, "")
    .replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[أإآ]/gu, "ا").replace(/ى/gu, "ي").toLowerCase().trim();
}

type Identity = "commercialRegistration" | "vatNumber";
type Claim = { key: Identity; digits?: string | undefined };
const label = /(?<cr>(?:سجل|رقم)\s*(?:ال)?تجاري|\b(?:crn?|commercial registration)\b)|ضريبي|رقم\s*(?:ال)?ضريب[ةه]|\b(?:vat|tax (?:id|number|registration))\b/gu;
const shapes = { commercialRegistration: /^\d{10}$/, vatNumber: /^3\d{13}3$/ };
const differentField = /(?:جوال|هاتف|ايميل|بريد|عنوان|هوي[ةه]|فاتور[ةه]|مستودع|\b(?:phone|mobile|email|address|invoice|iban)\b)/u;
const correctionCue = /(?:^|\s|،|,)(?:عفوا|تصحيح|اقصد|قصدي|بل|actually|i mean|i meant|correction)(?=[\s:،,])/u;

// Only carry an identifier type through consecutive answers to the same
// question. Do not inherit a value or infer a type from the number of digits.
function continuesNumber(value: string): boolean {
  if (differentField.test(value) || /(?:عميل|زبون|مورد|شرك|مؤسس|منشا|اضف|انشئ|الغاء|انس[يى]|تجاهل|\b(?:add|create|customer|supplier|company|cancel|forget)\b)/u.test(value)) return false;
  return /(?:\d{5}|يبدا|ابدا|ينتهي|بالبداي|صفر|اصفار|اخره|اوله|رقم|قصدي|اقصد|عفوا|صحح|تصحيح|غلط|خطا|اعد المحاول|حاول|اكتب|سجله|اعتمد|ثلاث|\b(?:start|end|zero|digits?|number|correct|actually|retry|try again|i mean)\b)/u.test(value) ||
    /^(?:نعم|تمام|ماشي|لا|صح|مش هيك|ايوا|اكمل|كمل|yes|no|ok|continue|[\d\s.,،\-]+)[.،! ]*$/u.test(value);
}

function offeredDigits(value: string): string | undefined {
  const current = value.split(correctionCue).at(-1) ?? "";
  const text = current.split(differentField, 1)[0] ?? "";
  const number = text.match(/(?<!\d)\d(?:[ \t-]?\d){9,15}(?!\d)/u);
  if (number) return number[0].replace(/\D/gu, "");
  // A common dictated form. Recognize only this explicit sequence for checking
  // a contradiction. The caller never receives a generated identifier.
  if (/(?:ثلاث[هة]?|3|three).{0,32}(?:13|ثلاث[هة]? عشر|thirteen)\s*(?:صفر|اصفار|zeros?).{0,32}(?:ثلاث[هة]?|3|three)/u.test(text))
    return "3" + "0".repeat(13) + "3";
  return undefined;
}

function labelsIn(value: string): Claim[] {
  const correction = value.split(correctionCue).at(-1) ?? "";
  const text = correction.match(label) ? correction : value;
  const matches = [...text.matchAll(label)];
  return matches.flatMap((m, i) => {
    const prefix = text.slice(0, m.index);
    if (/(?:مش|مو|ليس|بدلا من|not|instead of)\s*(?:الرقم|رقم)?\s*(?:ال)?$/u.test(prefix)) return [];
    const key: Identity = m.groups?.["cr"] ? "commercialRegistration" : "vatNumber";
    const suffix = text.slice(m.index + m[0].length, matches[i + 1]?.index);
    const digits = offeredDigits(suffix) ?? (matches.length === 1 ? offeredDigits(prefix) : undefined);
    return [{ key, digits }];
  });
}

function claims(text: string, history: readonly string[]): Claim[] {
  const value = normalize(text);
  const current = labelsIn(value);
  if (current.length || value.match(label) || !continuesNumber(value)) return current;
  for (const message of history.slice(0, 6)) {
    const previous = normalize(message);
    const prior = labelsIn(previous);
    if (prior.length) {
      const key = prior[0]!.key;
      return prior.every((c) => c.key === key) ? [{ key, digits: offeredDigits(value) }] : [];
    }
    if (previous.match(label) || !continuesNumber(previous)) break;
  }
  return [];
}

export function identifierConflict(text: string, previousNewestFirst: string[] = []): boolean {
  return claims(text, previousNewestFirst).some(({ key, digits }) => Boolean(digits && !shapes[key].test(digits)));
}

// The model may propose the opposite field or change the digits to fit a
// schema. Compare the tool's arguments to the latest user's own evidence.
export function ambiguousPartyIdentity(
  text: string, args: Record<string, unknown>, previousNewestFirst: string[] | string = [],
): boolean {
  const history = typeof previousNewestFirst === "string" ? [previousNewestFirst] : previousNewestFirst;
  const current = claims(text, history);
  const provided = (key: Identity) => typeof args[key] === "string" ? normalize(args[key]) : "";
  return current.some(({ key, digits }) => {
    const expected = provided(key);
    const opposite = provided(key === "vatNumber" ? "commercialRegistration" : "vatNumber");
    if (digits && (!shapes[key].test(digits) || opposite === digits || (expected && expected !== digits))) return true;
    return Boolean(opposite && !expected && current.every((c) => c.key === key));
  });
}

// Apply the same identifier rules on both assistant paths. Never strip, pad,
// reclassify or silently clear a field to get an invoice through validation.
export const partyIdentity = {
  vatNumber: z.string().trim().regex(shapes.vatNumber, "Saudi VAT number: 15 digits starting and ending with 3").optional()
    .describe("رقم ضريبي / VAT only. Never use a commercial registration here. Ask if its type or digits conflict."),
  commercialRegistration: z.string().trim().regex(shapes.commercialRegistration, "Commercial registration: 10 digits").optional()
    .describe("السجل التجاري / CR only. Preserve leading zeros. If the user says CR but gives 15 digits, clarify, do not assume VAT."),
  streetName: z.string().trim().min(1).max(200).optional(),
  buildingNumber: z.string().trim().min(1).max(20).optional(),
  district: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  postalCode: z.string().trim().regex(/^\d{5}$/, "Saudi postal code: 5 digits").optional()
    .describe("Only a verified postal code supplied by the user, never a placeholder."),
};
