import assert from "node:assert/strict";
import { test } from "node:test";
import { formatHijri } from "./hijri.ts";

// Published Saudi month starts (Umm al-Qura).
test("formats known Umm al-Qura month starts", () => {
  const samples = [
    ["2025-06-26", "Muharram 1, 1447"],
    ["2026-02-18", "Ramadan 1, 1447"],
    ["2026-03-20", "Shawwal 1, 1447"],
    ["2026-06-16", "Muharram 1, 1448"],
  ];
  for (const [gregorian, hijri] of samples) {
    assert.equal(formatHijri(new Date(`${gregorian}T00:00:00Z`), "en").replace(" AH", ""), hijri);
  }
});
