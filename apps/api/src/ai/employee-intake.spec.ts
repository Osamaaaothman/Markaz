import { employeeInput, employeeIntake } from "./employee-intake.js";

const day = "2026-12-19";
const start = "بدي اضيف بدي اضيف موظف جديد فاعطيني ايش المعلومات اللي بتحتاجها";
const details = "تمام اسمه سامي تجريبي تاريخ التعيين هو اليوم الراتب الاساسي هو 7,500";
const iban = "SA" + "53".repeat(11);
const iqama = "2123456789";
const ar = (turns: string[]) => employeeIntake(turns, "ar", day);
function reply(result: ReturnType<typeof employeeIntake>): string {
  if (result?.kind !== "reply") throw new Error("Expected intake questions");
  return result.text;
}
const draft = [start, details, "هو غير سعودي رقم الهوية ٢ ١٢٣ ٤٥٦ ٧٨٩"];
const expected = {
  name: "سامي تجريبي", hireDate: day, nationalId: iqama, isSaudi: false, bankIban: iban, basicSalary: "7500",
};

describe("Employee intake from visible user turns", () => {
  it("asks for all six mandatory inputs once and keeps the group of remaining questions short", () => {
    const first = ar([start]);
    expect(first?.kind).toBe("reply");
    if (first?.kind !== "reply") throw new Error("Missing intake questions");
    expect(first.text.split("\n- ")).toHaveLength(7);
    for (const key of ["الاسم", "الهوية", "سعودي", "الآيبان", "التعيين", "الراتب"]) expect(first.text).toContain(key);
    expect(first.text).not.toMatch(/اسم البنك|بالعربي/u);
    const followUp = ar([start, details, "طيب ليش ما ذكرت هاي المعلومات من قبل"]);
    expect(followUp).toEqual(ar([start, details]));
    expect(reply(followUp)).not.toMatch(/الاسم|التعيين|الراتب/u);
  });

  it("keeps context through format questions and retries, without exposing rejected private values", () => {
    const turns = [
      start, details,
      "طيب المنظف لا هو غير سعودي الجنسيه رقم الايبان اسم البنك البنك الاهلي رقم الايبان حاليا غير متوفر الرقم الوطني اصبحت لك",
      "رقم الايفون من ايش يتكون رقم الايبان",
    ];
    expect(reply(ar(turns))).toContain("24");
    turns.push("Sa" + "3".repeat(24), "انت انت خذ رقم خذ تاريخ اليوم", "Sa" + "4".repeat(26), "رقم الإقامة 2 123 456 789");
    const answer = reply(ar(turns));
    expect(answer).toContain("22");
    expect(answer).toContain("26");
    expect(answer).not.toMatch(/44444|2123456789|التعيين|الراتب|الاسم/u);
    expect(ar([...turns, iban.toLowerCase()])).toEqual({ kind: "ready", args: { ...expected, bankName: "البنك الاهلي" } });
  });

  it("never substitutes an invented ID, a missing IBAN or optional bank name", () => {
    const turns = [
      "طيب ممتاز بدي اضيف موظف جديد باسم سامي تجريبي الهويه حط اي رقم من عندك راتب الاساسي حط له 7,500 تاريخ التعيين هو تاريخ اليوم بس",
      "اوكي هو غير سعودي اسم البنك حاليا لا يتوفر رقم الايبان حاليا لا يتوفر رقم الهويه بحط ٢ ١٢٣ ٤٥٦ ٧٨٩",
    ];
    expect(reply(ar(turns.slice(0, 1)))).toContain("الهوية");
    expect(reply(ar(turns))).not.toMatch(/الهوية|الراتب|الاسم|التعيين|اسم البنك/u);
    expect(ar([...turns, iban])).toEqual({ kind: "ready", args: expected });
  });

  it("normalizes English and Arabic numerals as strings and does not round payroll figures", () => {
    const turns = ["Please add a new employee named Mina Test, non-Saudi, Iqama 2123456789",
      "hire date 9/7/2026, basic salary ٧٬٥٠٠٫٠٢٠٠", "IBAN SA 53 53 53 53 53 53 53 53 53 53 53"];
    expect(employeeIntake(turns, "en")).toEqual({
      kind: "ready", args: { ...expected, name: "Mina Test", hireDate: "2026-07-09", basicSalary: "7500.0200" },
    });
  });

  it.each([
    ["الراتب 0", "الراتب"], ["الراتب 7,50", "الراتب"], ["الراتب 1.23456", "الراتب"],
    ["تاريخ التعيين 2026-02-30", "التعيين"], ["الهوية غير متوفرة", "الهوية"],
    ["الهوية ١٢٣٤٥٦٧٨٩٠", "الهوية"], ["الهوية 123", "الهوية"],
  ])("discards the old value after %s", (correction, field) => {
    expect(reply(ar([...draft, correction, iban]))).toContain(field);
  });

  it("does not resurrect a superseded IBAN on a later message", () => {
    const turns = [start, details, iban, iban + "34", "غير سعودي", "الإقامة " + iqama];
    expect(reply(ar(turns))).toContain("الآيبان");
    expect(ar([...turns, "الراتب ٨٠٠٠", iban])).toEqual({ kind: "ready", args: { ...expected, basicSalary: "8000" } });
  });

  it("resolves today at the original message's date, including after 40 turns", () => {
    const earlier = [...draft, ...Array<string>(41).fill("شو ناقص")].map((text) => ({ text, today: day }));
    expect(employeeIntake([...earlier, { text: iban, today: "2026-12-20" }], "ar")).toEqual({ kind: "ready", args: expected });
    expect(reply(employeeIntake([...draft, iban], "ar"))).toContain("التعيين");
  });

  it("keeps unrelated turns out of the employee draft until explicit resumption", () => {
    const turns = [...draft, "اعطيني تقرير المبيعات", "الراتب 9999", iban];
    expect(ar(turns)).toBeNull();
    expect(ar([...turns, "نكمل الموظف", iban])).toEqual({ kind: "ready", args: expected });
    expect(ar([...turns, "الغي طلب الموظف", "نكمل الموظف", iban])).toBeNull();
    expect(reply(ar([...draft, "اضف موظف جديد", iban]))).toContain("الاسم");
  });

  it("does not initiate intake for a query, negation or detached personal details", () => {
    for (const text of ["كيف اضيف موظف", "لا تضيف موظف", "Don't add an employee", "موظف جديد؟", details, iban]) {
      expect(ar([text])).toBeNull();
    }
  });

  it("never infers nationality from a currency, ID number or bank account", () => {
    const turns = [start, details + " ريال سعودي", "الهوية ١٢٣٤٥٦٧٨٩٠", iban];
    expect(reply(ar(turns))).toContain("هل الموظف سعودي");
    expect(ar([...turns, "سعودي"])).toEqual({ kind: "ready", args: { ...expected, nationalId: "1234567890", isSaudi: true } });
  });

  it("does not lose the draft after a short acknowledgement or joined Arabic labels", () => {
    const turns = ["أضف موظف جديد اسمه سامي تجريبي هو غير سعودي وراتبه ٧٬٥٠٠ ريال وتاريخ تعيينه اليوم", "تمام", "رقم الإقامة " + iqama, iban];
    expect(ar(turns)).toEqual({ kind: "ready", args: expected });
  });

  it("keeps the review schema strict for an invalid date or salary", () => {
    expect(employeeInput.safeParse(expected).success).toBe(true);
    for (const invalid of [{ hireDate: "2026-02-29" }, { basicSalary: 7500 }, { basicSalary: "0" }, { bankIban: iban + "0" }]) {
      expect(employeeInput.safeParse({ ...expected, ...invalid }).success).toBe(false);
    }
  });
});
