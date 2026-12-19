import { ambiguousPartyIdentity, identifierConflict } from "./party-input.js";

const vatNumber = "300000000000003";
const commercialRegistration = "0012345678";
const prior = "بدنا نضيف له رقم السجل التجاري الخاص فيه رقم السجل التجاري هو يبدا ب 1 وينتهي عفوا يبدا بثلاث وينتهي بثلاث وفي النص اصفر";
const correction = "يا اخي ابدا بالبدايه ثلاثه ومن ثم 13 صفرا ومن ثم ثلاثه";

describe("Identity supplied in chat", () => {
  it.each([
    "السجل التجاري ٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣",
    "رقم السجل التِّجاري ۳۰۰۰۰۰۰۰۰۰۰۰۰۰۳",
    "رقم السجل التجاري 30000 00000 00003",
    "٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣ هو رقم السجل التجاري",
    "commercial registration number 300000000000003",
    "CR 300000000000003",
    "الرقم الضريبي ٠٠١٢٣٤٥٦٧٨",
    "VAT 0012345678",
    "VAT 100000000000001",
    "VAT 0012345678 and CR 300000000000003",
  ])("recognizes a mismatch in %s", (message) => {
    expect(identifierConflict(message, [])).toBe(true);
  });

  it("checks only the new number and refuses silently swapping or shortening it", () => {
    expect(identifierConflict(correction, [prior])).toBe(true);
    const history = ["لا غلط", correction, prior];
    expect(identifierConflict(vatNumber, history)).toBe(true);
    expect(ambiguousPartyIdentity(vatNumber, { vatNumber }, history)).toBe(true);
    expect(ambiguousPartyIdentity(vatNumber, { commercialRegistration }, history)).toBe(true);
    expect(ambiguousPartyIdentity("أعد المحاولة", { vatNumber }, history)).toBe(true);
    expect(identifierConflict(commercialRegistration, history)).toBe(false);
    expect(ambiguousPartyIdentity(commercialRegistration, { commercialRegistration }, history)).toBe(false);
  });

  it("stops the lookback at six previous user turns", () => {
    const history = ["حاول", "صحح الرقم", "لا", "ابدا بثلاثة", "الرقم خطأ", prior];
    expect(identifierConflict("۳۰۰۰۰۰۰۰۰۰۰۰۰۰۳", history)).toBe(true);
    expect(identifierConflict(vatNumber, ["حاول", ...history])).toBe(false);
  });

  it("respects an explicit change of label and keeps two correctly labelled numbers separate", () => {
    expect(identifierConflict("بل الرقم الضريبي 300000000000003", [prior])).toBe(false);
    expect(identifierConflict("السجل التجاري 300000000000003، عفوا اقصد الرقم الضريبي 300000000000003", [])).toBe(false);
    expect(identifierConflict("السجل التجاري 300000000000003، عفوا 0012345678", [])).toBe(false);
    expect(identifierConflict("السجل التجاري 0012345678، عفوا 300000000000003", [])).toBe(true);
    expect(ambiguousPartyIdentity(vatNumber, { vatNumber }, ["قصدي الرقم الضريبي مش السجل التجاري", prior])).toBe(false);
    expect(identifierConflict(commercialRegistration, ["قصدي الرقم الضريبي", prior])).toBe(true);
    expect(identifierConflict("CR 0012345678 and VAT 300000000000003", [])).toBe(false);
    expect(ambiguousPartyIdentity("CR 0012345678 and VAT 300000000000003", { vatNumber, commercialRegistration })).toBe(false);
  });

  it("does not attach a label to an unrelated party, phone number or ambiguous conversation", () => {
    expect(identifierConflict(vatNumber, [])).toBe(false);
    expect(identifierConflict(vatNumber, ["اعرض الفواتير", prior])).toBe(false);
    expect(identifierConflict(vatNumber, ["أضف عميل جديد", prior])).toBe(false);
    expect(identifierConflict("هاتفه 0012345678", ["رقم ضريبي"])).toBe(false);
    expect(identifierConflict("ما هو طول رقم السجل التجاري؟", [prior])).toBe(false);
    expect(identifierConflict(vatNumber, ["الرقم الضريبي والسجل التجاري"])).toBe(false);
    expect(ambiguousPartyIdentity("أضف شركة جديدة", { vatNumber }, [prior])).toBe(false);
  });
});
