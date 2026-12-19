import { AIMessage } from "@langchain/core/messages";
import { textOf, type Locale, type RunResult } from "@erp/ai";

function normalized(text: string): string {
  return text.replace(/[\u064b-\u065f\u0670ـ]/gu, "").replace(/[إأآ]/gu, "ا").trim().toLowerCase();
}

export function overviewQuestion(text: string): boolean {
  return /^(?:(?:مرحبا |طيب |اعطيني |احكيلي |اعرض لي |اعرض )*(?:(?:كيف|شو|ايش) )?(?:وضع|حالة|ملخص) الشرك[ةه](?: اليوم| الان)?|(?:company overview|how is (?:the |my )?company(?: doing)?)(?: today)?)\s*[؟?.!]*$/u.test(normalized(text));
}

export function dashboardRequest(text: string): boolean {
  return /(?:لوح[ةه] (?:التحكم|المعلومات|المؤشرات)|مؤشرات الشرك[ةه]|ملخص (?:وضع )?الشرك[ةه]|\bdashboard\b|company (?:overview|kpis))/iu.test(normalized(text)) &&
    !/(?:كيف (?:افتح|ادخل|استخدم)|وين (?:بلاقي|الاقي)|how (?:do i|to) (?:open|access|use))/iu.test(normalized(text));
}

interface Check {
  freshData?: string;
  question: string;
  locale: Locale;
  timeline: readonly { tool: string; ok: boolean; errorCode?: string }[];
  reads: ReadonlySet<string>;
  approved: readonly string[];
  waiting: boolean;
  result: RunResult;
}

const amounts = (text: string): string[] => Array.from(text
  .replace(/[٠-٩]/g, n => String(n.charCodeAt(0) - 1632))
  .replace(/[٬,](?=\d{3}(?:\D|$))/g, "").replaceAll("٫", ".")
  .matchAll(/-?\d+(?:\.\d+)?/g), ([match]) => match.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));

// Never use old chat text as evidence of a fresh query or a successful write.
// Return the same final text for event delivery and history on the next turn.
export function checkAnswer(input: Check): { answer: string; reason?: string } {
  const { result, question, timeline, locale, waiting, reads, approved } = input;
  const index = result.newMessages.length - 1;
  const last = result.newMessages[index];
  if (last?.getType() !== "ai" || (last as AIMessage).tool_calls?.length || result.stoppedForClarify) return { answer: "" };
  const raw = textOf(result.newMessages[index]?.content);
  const text = normalized(raw);
  const q = normalized(question);
  const replace = (reason: string, ar: string, en: string) => {
    const answer = locale === "ar" ? ar : en;
    result.newMessages[index] = new AIMessage(answer);
    return { answer, reason };
  };
  const saved = /(?:تم(?:ت)? (?:بنجاح )?(?:حفظ|انشاء|تسجيل|ترحيل|تحويل|تحديث|اصدار|سداد|دفع|اضافة|اعتماد)|قمت ب(?:انشاء|تسجيل|حفظ|اضافة|تحديث|تحويل)|(?:^|\s)(?:saved|posted|created|converted|updated|issued|paid|executed) (?:successfully|the|your)|(?:has|have|was|were) (?:been )?(?:successfully )?(?:saved|posted|created|issued|paid|executed|updated))/iu.test(text);
  if (saved && (result.proposals.length || waiting || (!approved.length && !result.executed.length))) {
    return result.proposals.length || waiting
      ? replace("pending", "الطلبات المعلّقة بانتظار المراجعة. تحقّق من حالة كل بطاقة وتنبيهاتها قبل الاعتماد.", "Changes are pending review. Check each card and its warnings before approval.")
      : replace("unconfirmed", "لم أتلقَّ تأكيدًا بتنفيذ هذه العملية. راجع حالة الطلب في سجل المحادثة.", "I have no confirmation of this action. Check the conversation for its status.");
  }
  if (/(?:كـ? ?(?:string|نص رقمي|رقم نصي|نص عشري)|(?:ادخل|ارسل|زودني|اكتب).{0,70}(?:كنص|json|yyyy-mm-dd)|(?:send|provide|enter|format).{0,60}(?:as a string|json|yyyy-mm-dd))/i.test(text)) {
    return replace("wire_format", "تعذّر عليّ تجهيز الحقول بالشكل المطلوب. احتفظت برسالتك ولا يلزم تحويل القيم إلى صيغة برمجية.", "I couldn't prepare the fields. Your message is saved. No special programming format is needed.");
  }
  if (/(?:لا (?:املك|تتوفر لدي|توجد لدي|تملك|تتوفر لك) (?:ال)?صلاحي|ليس (?:لدي|لديك) (?:ال)?صلاحي|do not have permission|don.t have permission|not authorized)/i.test(text) &&
    !timeline.some(t => t.errorCode === "FORBIDDEN")) {
    return replace("denial", "لم أتحقق من إمكانية تنفيذ الطلب. لم يصلني رفض صلاحية من النظام.", "I could not verify whether this action is available. No permission denial was returned.");
  }
  const live = overviewQuestion(question) || dashboardRequest(question) || /(?:رصيد|ارصد[ةه]|المستحق|كميات|كم .{0,30}مخزون|مبيعات اليوم|balance|stock level|outstanding|current inventory)/i.test(q);
  if (live && !result.proposals.length && !result.executed.length && !approved.length && amounts(raw).length) {
    const fresh = timeline.filter(t => t.ok && reads.has(t.tool));
    const evidence = result.newMessages.filter(m => m.getType() === "tool" && fresh.some(t => t.tool === m.name)).map(m => textOf(m.content));
    const facts = new Set(amounts([...evidence, input.freshData ?? ""].join(" ")));
    // Exclude calendar dates and numbered-list markers from currency checks.
    const claimed = amounts(raw.replace(/\d{4}-\d\d-\d\d/g, "").replace(/^\s*\d+[.)]\s/gm, ""));
    if (!fresh.length || claimed.some(n => !facts.has(n))) {
      return replace("unverified_figures", "لم أتمكّن من مطابقة الأرقام مع قراءة حديثة. راجع نتائج الاستعلام الظاهرة أو أعد الطلب.", "I couldn't verify the figures against a fresh read. Check the displayed results or retry.");
    }
  }
  return { answer: raw };
}
