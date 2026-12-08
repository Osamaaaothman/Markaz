// Hijri dates are display only. Stored and posted dates stay Gregorian, and nothing
// is ever calculated from the value formatted here.
const STORAGE_KEY = "erp-hijri";

export function isHijriShown(): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "1";
}

export function setHijriShown(shown: boolean): void {
  localStorage.setItem(STORAGE_KEY, shown ? "1" : "0");
}

// Takes a date whose UTC parts are the calendar date. Umm al-Qura is the official Saudi calendar.
export function formatHijri(utcDate: Date, locale: string): string {
  const language = locale.startsWith("ar") ? "ar" : "en";
  return new Intl.DateTimeFormat(`${language}-u-ca-islamic-umalqura-nu-latn`, {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(utcDate);
}
