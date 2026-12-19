import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { type RunResult, wrapUntrusted } from "@erp/ai";
import { checkAnswer, dashboardRequest, overviewQuestion } from "./answer-check.js";

function verify(text: string, question = "شو صار؟", data?: unknown, dashboard = false) {
  const fresh = data !== undefined;
  const tool = dashboard ? "dashboard_overview" : "stock_read";
  const result: RunResult = {
    newMessages: [
      ...(fresh && !dashboard ? [new ToolMessage({ content: wrapUntrusted(data), name: tool, tool_call_id: "1" })] : []),
      new AIMessage(text),
    ],
    hitStepLimit: false, stoppedForClarify: false, proposals: [], executed: [], withdrawn: [], usage: { input: 0, output: 0 },
  };
  const checked = checkAnswer({ question, result, reads: new Set([tool]), waiting: false, locale: "ar",
    timeline: fresh ? [{ tool, ok: true }] : [], approved: [], freshData: dashboard ? wrapUntrusted(data) : "" });
  expect(result.newMessages.at(-1)?.content).toBe(checked.answer);
  return checked;
}

describe("final assistant text", () => {
  it.each([
    ["تمت إضافة العميل.", "unconfirmed"],
    ["تم حفظ الطلب", "unconfirmed"],
    ["أرسل المبلغ كـ string", "wire_format"],
    ["يرجى إدخال المبلغ كـ string", "wire_format"],
    ["أرسل الراتب كنص رقمي", "wire_format"],
    ["ليس لديك صلاحية", "denial"],
  ])("checks the delivered answer and its history for %s", (text, reason) => {
    expect(verify(text).reason).toBe(reason);
  });

  it("checks Arabic figures against a current authorized read with decimal formatting", () => {
    expect(verify("الرصيد ١٬٥٠٠٫٥٠", "ما هو الرصيد؟", { amount: "1500.5" }).reason).toBeUndefined();
    expect(verify("الرصيد ١٬٥٠٠٫٥٠", "ما هو الرصيد؟", { amount: "1400.50" }).reason).toBe("unverified_figures");
    expect(verify("الرصيد ١٢٠", "ما هو الرصيد؟").reason).toBe("unverified_figures");
  });

  it("accepts a current dashboard result but rejects an old figure", () => {
    const question = "ملخص لوحة التحكم، كم صنف تحت حد إعادة الطلب؟";
    expect(overviewQuestion("كيف وضع الشركة اليوم؟")).toBe(true);
    expect(dashboardRequest(question)).toBe(true);
    expect(dashboardRequest("كيف أفتح لوحة التحكم؟")).toBe(false);
    expect(verify("عدد الأصناف ١", question, { belowReorder: 1 }, true).reason).toBeUndefined();
    expect(verify("عدد الأصناف ٠", question, { belowReorder: 1 }, true).reason).toBe("unverified_figures");
  });
});
