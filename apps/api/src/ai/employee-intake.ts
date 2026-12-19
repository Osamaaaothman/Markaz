import { z } from "zod";

// Keep model calls, edited cards and the conversational form on one schema.
export const employeeInput = z.object({
  name: z.string().trim().min(1).max(200).describe("Full name in English or as given"),
  nameAr: z.string().trim().max(200).optional(),
  nationalId: z.string().regex(/^[12]\d{9}$/, "10 digits: 1... for Saudi ID, 2... for Iqama").describe("Saudi national ID or Iqama number"),
  isSaudi: z.boolean().describe("true for a Saudi national"),
  bankIban: z.string().regex(/^SA\d{22}$/, "Saudi IBAN: SA followed by 22 digits"),
  bankName: z.string().trim().max(100).optional(),
  hireDate: z.iso.date(),
  basicSalary: z.string().regex(/^(?=.*[1-9])\d{1,15}(?:\.\d{1,4})?$/).describe("Monthly basic salary as a positive decimal string"),
});

type Locale = "ar" | "en";
type Field = keyof typeof employeeInput.shape;
type Draft = Partial<Record<Field, string | boolean>>;
type Turn = string | { readonly text: string; readonly today: string };
type Intake = { kind: "reply"; text: string } | { kind: "ready"; args: Record<string, unknown> };

const copy = {
  ar: {
    intro: "لإعداد بطاقة الموظف للمراجعة، أرسل البيانات التالية معًا أو على دفعات.",
    remaining: "احتفظت بالبيانات السابقة. أحتاج فقط إلى إكمال أو تصحيح ما يلي.",
    cancelled: "أوقفت طلب إضافة الموظف.",
    iban: "صيغة الآيبان السعودي في النظام هي SA ثم 22 رقمًا، أي 24 خانة إجمالًا. انسخه من البنك كما هو.",
    ibanLength: (count: number) => "الآيبان الذي أرسلته يحتوي على " + count + " رقمًا بعد SA. المطلوب 22 رقمًا بالضبط. انسخه من البنك دون حذف أو إضافة أرقام.",
    name: "الاسم الكامل",
    nationalId: "رقم الهوية أو الإقامة من 10 أرقام، يبدأ بـ 1 للسعودي أو 2 للمقيم",
    isSaudi: "هل الموظف سعودي أم غير سعودي؟",
    bankIban: "الآيبان، حرفا SA ثم 22 رقمًا",
    hireDate: "تاريخ التعيين باليوم والشهر والسنة",
    basicSalary: "الراتب الأساسي الشهري بمبلغ أكبر من صفر",
  },
  en: {
    intro: "To prepare the employee for review, send these details together or in separate messages.",
    remaining: "I kept your earlier details. Please provide or correct only the following.",
    cancelled: "I stopped collecting details for this employee.",
    iban: "The Saudi IBAN format here is SA followed by 22 digits, 24 characters in total. Copy it exactly from your bank.",
    ibanLength: (count: number) => "Your IBAN contains " + count + " digits after SA. It needs exactly 22. Copy it directly from your bank.",
    name: "Full name",
    nationalId: "10-digit national ID starting with 1 or Iqama starting with 2",
    isSaudi: "Saudi or non-Saudi",
    bankIban: "IBAN with SA followed by 22 digits",
    hireDate: "Hire date (YYYY-MM-DD)",
    basicSalary: "Positive monthly basic salary",
  },
};
const required = ["name", "nationalId", "isSaudi", "bankIban", "hireDate", "basicSalary"] as const;

// Match labels on a folded copy. Offsets into the original remain valid, so no
// substitutions made for recognition are applied to a person's actual name.
function normalize(text: string): string {
  return text.normalize("NFKC").replace(/[\u064B-\u065F\u0640\u200e\u200f]/gu, "")
    .replace(/[٠-٩۰-۹]/gu, (c) => String(c.charCodeAt(0) % 16))
    .replace(/٫/gu, ".").replace(/٬/gu, ",").trim();
}
const fold = (s: string) => s.replace(/[أإآٱ]/gu, "ا").replace(/ة/gu, "ه");
const newEmployee = /(?<![\p{L}\d])(?:(?:اضيف|اضف|ضيف|اضافه|انشئ|انشاء|سجل|تسجيل|عين|تعيين|اعمل)(?:\s+لي)?\s+(?:ال)?موظفه?(?:\s+جديده?)?|(?:add|create|register|hire|onboard)\s+(?:(?:a|an|new|the)\s+)*employee)(?![\p{L}\d])/iu;
const resume = /(?:كمل|اكمل|نكمل|متابعه|نرجع|تابع|resume|continue).{0,30}(?:موظف|employee)/iu;
const cancel = /^(?:(?:طيب|خلاص|تمام|please)\s+)*(?:الغ|الغي|الغاء|اوقف|وقف|انسى|انس|بلاش|ما بدي|لا تضيف|cancel|stop|forget|never mind)(?:\s+(?:طلب|اضافه|تسجيل|هذا|الطلب|العمليه|الموضوع|الموظف|موظف|the|employee|this|it|request|adding))*[\s.!،]*$/iu;
const otherTopic = /(?:فاتور|مبيعات|المخزون|عميل|مورد|المشتريات|تقرير|رصيد|كشف حساب|عرض سعر|عدد الموظفين|سند قبض|سند صرف|\b(?:invoice|sales|inventory|stock|customer|supplier|report|balance|quotation|payments?)\b)/iu;

const labels = {
  bankName: /(?:اسم\s+(?:ال)?بنك|bank name)/iu,
  nameAr: /(?:الاسم بالعربي|arabic name)/iu,
  name: /(?:ب?اسم(?:ه|ها)?|الاسم)(?:\s+(?:الموظفه?|الكامل))?|(?:full\s+)?name(?:d)?/iu,
  bankIban: /(?:رقم\s+)?(?:ال)?ايبان|(?:bank\s+)?iban/iu,
  nationalId: /(?:رقم\s+)?(?:ال)?(?:هويه(?:\s+الوطنيه)?|اقامه)|(?:ال)?رقم\s+(?:ال)?وطني|(?:national\s+)?id(?:\s+number)?|iqama(?:\s+number)?/iu,
  isSaudi: /(?:ال)?جنسي(?:ه|ته|تها)|nationality|citizenship/iu,
  hireDate: /(?:تاريخ\s+(?:ال)?(?:(?:تعيين|توظيف|التحاق)(?:ه|ها)?|مباشره|بدء العمل|بدايه العمل)|(?:hire|start|joining) date|date of (?:hire|joining)|hired on)/iu,
  basicSalary: /(?:ال)?راتب(?:ه|ها)?(?:\s+(?:ال)?اساسي)?(?:\s+الشهري)?|(?:(?:monthly|basic)\s+)*salary/iu,
};
// Currency, an ID label and a Saudi bank account do not establish citizenship.
const nationality = /(?<!ريال\s+)(?:غير\s+|مش\s+|مو\s+|ليس\s+)?سعوديه?|(?:non[- ]?|not (?:a )?)?saudi(?!\s+(?:riyal|iban|id|national id|bank))/iu;
const patterns = { ...labels, explicit: nationality, sa: /sa(?=\s*\d)/iu };
const markers = new RegExp(
  "(?<![\\p{L}\\d])(?:و(?=[\\u0600-\\u06ff]))?(?:" +
  Object.entries(patterns).map(([key, value]) => "(?<" + key + ">" + value.source + ")").join("|") +
  ")(?![\\p{L}])", "giu",
);
const unavailable = /(?:غير متوفر|لا يتوفر|مش متوفر|ما عندي|اي رقم|من عندك|افتراضي|وهمي|غير معروف|unknown|unavailable|not available|any number|make up|invent|random|placeholder)/iu;

function clean(value: string): string {
  return value.trim().replace(/^[\s:=،,؛;]+/u, "")
    .replace(/^(?:(?:هو|هي|خليه|خلي|حط|له|لها|بحط|يكون|الصحيح|الى|إلى|عدل|is|to|of|should be|now)\s+)+/iu, "")
    .replace(/(?:\s+(?:و|بس|فقط|هو|هي|and|please))?[\s.!،,؛;]*$/iu, "").trim();
}

function dateValue(value: string, today: string | undefined): string {
  if (/^(?:(?:بتاريخ|تاريخ)\s+)?(?:اليوم|today)$/iu.test(value)) return today ?? "";
  const parts = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/u.exec(value);
  if (!parts) return "";
  const [, a = "", month = "", b = ""] = parts;
  const [year, day] = a.length === 4 ? [a, b] : [b, a];
  return [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
}

function salary(value: string): string {
  const amount = value.replace(/\s*(?:ريال(?: سعودي)?|ر\.س|sar)(?:\s+شهريا)?$/iu, "").trim();
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?$/u.test(amount)) return amount.replaceAll(",", "");
  return amount;
}

function missing(draft: Draft) {
  return required.filter((key) => !employeeInput.shape[key].safeParse(draft[key]).success ||
    (key === "nationalId" && typeof draft.isSaudi === "boolean" &&
      String(draft.nationalId).startsWith(draft.isSaudi ? "2" : "1")));
}

function assign(draft: Draft, key: Field, raw: string, today: string | undefined): void {
  const value = clean(raw);
  const text = fold(value);
  // Clearing first is intentional: a later invalid correction supersedes an
  // older valid value. It is never safe to fall back to the old ID or salary.
  delete draft[key];
  if (!value || unavailable.test(text)) return;
  switch (key) {
    case "isSaudi":
      if (/^(?:سعوديه?|saudi)$/iu.test(text)) draft[key] = true;
      else if (/^(?:(?:غير|مش|مو|ليس)\s+سعوديه?|(?:non[- ]?|not (?:a )?)saudi)$/iu.test(text)) draft[key] = false;
      break;
    case "nationalId":
    case "bankIban":
      draft[key] = text.replace(/\s+/gu, "").toUpperCase();
      break;
    case "hireDate": draft[key] = dateValue(text, today); break;
    case "basicSalary": draft[key] = salary(text); break;
    default:
      if (/^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u.test(value) && employeeInput.shape[key].safeParse(value).success) draft[key] = value;
  }
}

// Only consume text supplied by the user. No assistant replies, old tool calls,
// suggested examples or summaries can fill a private field.
function collect(draft: Draft, input: string, today: string | undefined): boolean {
  const text = fold(input);
  const matches = [...text.matchAll(markers)];
  let touched = false;
  for (const [i, m] of matches.entries()) {
    const key = (Object.keys(patterns) as (keyof typeof patterns)[]).find((k) => m.groups?.[k]);
    if (!key) continue;
    const next = matches[i + 1];
    const raw = input.slice(m.index + m[0].length, next?.index);
    if (key === "explicit") assign(draft, "isSaudi", m.groups!["explicit"]!, today);
    else if (key === "sa") assign(draft, "bankIban", "SA" + raw, today);
    else if (key === "isSaudi" && !clean(raw) && (next?.groups?.["explicit"] || matches[i - 1]?.groups?.["explicit"])) continue;
    else assign(draft, key, raw, today);
    touched = true;
  }
  if (touched) return true;
  const only = missing(draft);
  if (/(?:^|\s)(?:خذ|حط|اعتمد|استخدم|use)\s+(?:تاريخ اليوم|اليوم|today)$/iu.test(text)) {
    assign(draft, "hireDate", "today", today);
  } else if (/^(?:تاريخ اليوم|اليوم|today)$/iu.test(text) || /^(?:\d+[./-]){2}\d+$/u.test(text)) {
    assign(draft, "hireDate", text, today);
  } else if (/^\d[\d\s]+$/u.test(text) && text.replace(/\s/gu, "").length === 10 && only.includes("nationalId")) {
    assign(draft, "nationalId", text, today);
  } else if (only.length === 1 && only[0] === "basicSalary" && /^\d[\d.,]*$/u.test(text)) {
    assign(draft, "basicSalary", text, today);
  } else return false;
  return true;
}

/**
 * Replay visible user turns after the latest employee card. The caller scopes
 * them to the authorized conversation and passes the local day at each send.
 * A ready result is input for a review card, never permission to execute.
 */
export function employeeIntake(turns: readonly Turn[], locale: Locale, today?: string): Intake | null {
  const strings = copy[locale];
  let draft: Draft | undefined;
  let paused = false;
  let result: Intake | null = null;
  for (const turn of turns) {
    result = null;
    const input = normalize(typeof turn === "string" ? turn : turn.text);
    const text = fold(input);
    const day = typeof turn === "string" ? today : turn.today;
    const begin = newEmployee.exec(text);
    const continuing = draft && resume.test(text);
    if (draft && cancel.test(text)) {
      draft = undefined;
      result = { kind: "reply", text: strings.cancelled };
      continue;
    }
    if (begin && /(?:لا|ما بدي|do not|don't|never|how (?:do i|to)|كيف)\s+$/iu.test(text.slice(0, begin.index))) continue;
    if (begin && !continuing) {
      draft = {};
      paused = false;
    } else if (!draft || (paused && !continuing)) continue;
    else if (continuing) paused = false;
    if (otherTopic.test(text) && !begin) {
      paused = true;
      continue;
    }
    const formatQuestion = /(?:ايبان|iban)/iu.test(text) && /(?:يتكون|كيف|كم|صيغه|شكل|format|how many|what is)/iu.test(text);
    const reminder = /(?:ليش|ما ذكرت|شو ناقص|ايش ناقص|شو ضل|ايش باقي|what else|why|what.*missing)|^(?:تمام|طيب|اوكي|حاضر|ok|okay|thanks)[.!]*$/iu.test(text);
    if (!formatQuestion && !reminder && !collect(draft, input, day) && !begin && !continuing) {
      paused = true;
      continue;
    }
    const fields = missing(draft);
    if (fields.length) {
      const intro = formatQuestion ? strings.iban : begin ? strings.intro : strings.remaining;
      const iban = draft.bankIban;
      const items = fields.map((key) => {
        if (key === "bankIban" && typeof iban === "string" && /^SA\d+$/u.test(iban)) {
          return "- " + strings.ibanLength(iban.length - 2);
        }
        return "- " + strings[key];
      });
      result = { kind: "reply", text: [intro, ...items].join("\n") };
    } else {
      const checked = employeeInput.safeParse(draft);
      if (checked.success) result = { kind: "ready", args: checked.data };
    }
  }
  return result;
}
