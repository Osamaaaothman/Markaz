// Focus a single review request on existing party tools. Multi-document
// requests, attachments, negations and ambiguous follow-ups stay on the agent.
function fold(text: string) {
  return text.normalize("NFKC").replace(/[\u064b-\u065fـ]/gu, "").replace(/[أإآ]/gu, "ا")
    .replace(/[٠-٩۰-۹]/gu, digit => String(digit.charCodeAt(0) & 15)).trim().toLowerCase();
}

export function simplePartyRequest(input: string): "parties_createCustomer" | "parties_createSupplier" | undefined {
  const text = fold(input);
  if (text.length > 450 || /(?:فاتور|عرض سعر|امر |مبيعات|شراء|توريد|سداد|دفع|سند|رصيد|استلام|تسليم|ثم |بعدين|صنف|موظف|منتج|حساب|invoice|order|sale|payment|receipt|and then)/u.test(text)) return;
  const matches = [...text.matchAll(/(?:^|\s)(?:ال)?(عميل|زبون|مورد|customer|supplier)(?:ا|ه)?(?=\s|[.,،:]|$)/gu)];
  if (matches.length !== 1 || !/^(?:(?:بدي|ممكن|لو سمحت|please) )?(?:اضف|اضيف|ضيف|سجل|انشئ|اضافة|create|add|register)\s+(?:لي |a |a new |new )?(?:ال)?(?:عميل|زبون|مورد|customer|supplier)/u.test(text)) return;
  return /مورد|supplier/u.test(matches[0]![1]!) ? "parties_createSupplier" : "parties_createCustomer";
}

// An explicit, single phone edit can be applied to one pending card without
// retyping other fields or giving the model an opportunity to change them.
export function phoneCorrection(input: string): string | undefined {
  const text = fold(input);
  const match = text.match(/^(?:صحح|عدل|غير|استبدل|change|correct|update)\s+(?:(?:لي|the)\s+)?(?:رقم\s+)?(?:الجوال|الهاتف|الموبايل|التلفون|جواله|هاتفه|phone(?: number)?|mobile)(?:\s+(?:فقط|في الطلب السابق|في البطاق[ةه]|للعميل|only|on the previous card)){0,3}\s*(?:الي|الى|ل|to|:)?\s*(\+?\d{7,15})(?:[،, ]+\s*(?:و?ابق باقي البيانات كما هي|فقط|only|keep everything else unchanged))?[.!]?$/u);
  return match?.[1];
}
