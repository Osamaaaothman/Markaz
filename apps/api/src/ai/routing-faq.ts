import type { Locale } from "@erp/ai";

// Only versioned product help belongs here. Never interpolate user text, model
// output, company values or the state of a particular change into these replies.
export const FAQ_VERSION = "faq-v1";

type Topic = "greeting" | "modes" | "approval" | "review" | "ask";
type Translations = Record<Locale, Record<Topic, string>>;

const answers: Translations = {
  ar: {
    greeting: "أهلاً بك في مركز. ما الذي تريد معرفته عن شركتك؟",
    modes: "وضع «سؤال» للقراءة فقط. في «مراجعة» يظهر لك كل تغيير قبل حفظه. في «تلقائي» تُحفظ التغييرات البسيطة مباشرة، وتحتاج العمليات الحساسة إلى موافقتك. يعتمد توفر الأوضاع على صلاحياتك وإعدادات الشركة.",
    approval: "راجع التفاصيل في بطاقة التغيير، ثم اضغط «موافقة» إذا كانت صحيحة. كتابة الموافقة في المحادثة لا تنفّذ التغيير. تحقّق من نتيجة التنفيذ على البطاقة.",
    review: "في وضع «مراجعة» يعرض المساعد التغييرات المقترحة في بطاقات. يمكنك مراجعة التفاصيل والموافقة على كل تغيير أو رفضه قبل الحفظ.",
    ask: "وضع «سؤال» للقراءة فقط. تستطيع الاستفسار عن البيانات المتاحة لك دون تغيير أي سجل.",
  },
  en: {
    greeting: "Welcome to Markaz. What would you like to know about your company?",
    modes: "Ask is read-only. Review shows each change before saving. Auto saves simple changes immediately and asks for approval on sensitive actions. Available modes depend on your permissions and company settings.",
    approval: "Check the details on the change card. If they are correct, select Approve. Typing approval in chat does not execute the change. Check the result on the card.",
    review: "In Review mode, the assistant shows changes on cards. You can check the details and approve or reject each change before it is saved.",
    ask: "Ask mode is read-only. You can ask about data you have permission to see without changing any records.",
  },
};

// Match the entire utterance. A greeting followed by a request must reach the
// assistant. The input language takes priority over the UI language.
const phrases: Record<Locale, Record<Topic, readonly string[]>> = {
  ar: {
    greeting: ["السلام عليكم", "مرحبا", "أهلا", "أهلا وسهلا", "صباح الخير", "مساء الخير"],
    modes: ["ما هي أوضاع المساعد", "ما هي أوضاع المحادثة", "ما الفرق بين أوضاع المساعد", "ما الفرق بين سؤال ومراجعة وتلقائي", "ما الفرق بين وضع السؤال ووضع المراجعة"],
    approval: ["كيف أوافق على التغيير", "كيف أوافق على التغييرات", "كيف أوافق على البطاقة", "كيف أعتمد التغيير"],
    review: ["ما هو وضع المراجعة", "ما هو وضع مراجعة", "كيف يعمل وضع المراجعة"],
    ask: ["ما هو وضع السؤال", "ما هو وضع سؤال", "كيف يعمل وضع السؤال"],
  },
  en: {
    greeting: ["hello", "hi", "good morning", "good evening"],
    modes: ["what are the assistant modes", "what are the chat modes", "what is the difference between ask and review"],
    approval: ["how do i approve a change", "how do i approve changes", "how do i approve a card"],
    review: ["what is review mode", "how does review mode work"],
    ask: ["what is ask mode", "how does ask mode work"],
  },
};

export function normalizeQuestion(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[\u0640\u064b-\u0652]/gu, "")
    .replace(/[إأآ]/gu, "ا").replace(/\s+/gu, " ").trim().replace(/[؟?!.]+$/u, "").trimEnd();
}

const topics = new Map<string, { locale: Locale; topic: Topic }>();
for (const locale of ["ar", "en"] as const) {
  for (const topic of Object.keys(phrases[locale]) as Topic[]) {
    for (const phrase of phrases[locale][topic]) topics.set(normalizeQuestion(phrase), { locale, topic });
  }
}

export function findFaq(question: string) {
  return topics.get(question);
}

export function faqAnswer(locale: Locale, topic: Topic): string {
  return answers[locale][topic];
}
