import { phoneCorrection, simplePartyRequest } from "./party-route.js";

it("offers party tools for one request and preserves multi-step intent", () => {
  expect(simplePartyRequest("أضف عميلاً جديداً اسمه شركة الاختبار، جواله 0500000001. جهز بطاقة المراجعة.")).toBe("parties_createCustomer");
  expect(simplePartyRequest("add a new supplier named Test")).toBe("parties_createSupplier");
  for (const text of ["لا تضيف عميل", "كيف أضيف عميل", "أضف عميل وبعدين اعمل عرض سعر", "أضف عميل وأنشئ فاتورة", "أضف عميل مع مورد", "add customer and create an invoice"]) {
    expect(simplePartyRequest(text)).toBeUndefined();
  }
});

it("only changes a single explicitly identified phone number", () => {
  expect(phoneCorrection("صحح رقم الجوال فقط في الطلب السابق إلى 0500000002 وأبقِ باقي البيانات كما هي.")).toBe("0500000002");
  expect(phoneCorrection("غير رقم الهاتف إلى ٠٥٠٠٠٠٠٠٠٣")).toBe("0500000003");
  expect(phoneCorrection("update the phone to +966500000004")).toBe("+966500000004");
  for (const text of ["0500000002", "لا تعدل رقم الجوال إلى 0500000002", "عدل رقم الجوال إلى 0500000002 والاسم كمان", "غير رقم الجوال 0500000002 أو 0500000004"]) {
    expect(phoneCorrection(text)).toBeUndefined();
  }
});
