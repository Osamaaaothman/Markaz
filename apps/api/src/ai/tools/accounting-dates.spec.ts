import { calendar, validateRange } from "./accounting-dates.js";

describe("accounting calendar", () => {
  it.each([
    ["Asia/Riyadh", "2026-11-25", "2026-11-24T21:00:00.000Z", "2026-11-25T21:00:00.000Z"],
    ["Asia/Riyadh", "2026-12-31", "2026-12-30T21:00:00.000Z", "2026-12-31T21:00:00.000Z"],
    ["UTC", "0001-01-01", "0001-01-01T00:00:00.000Z", "0001-01-02T00:00:00.000Z"],
    ["UTC", "9999-12-31", "9999-12-31T00:00:00.000Z", "+010000-01-01T00:00:00.000Z"],
    ["Asia/Riyadh", "2024-02-29", "2024-02-28T21:00:00.000Z", "2024-02-29T21:00:00.000Z"],
    ["America/New_York", "2026-03-08", "2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"],
    ["America/New_York", "2026-11-01", "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z"],
  ])("uses both local midnights in %s on %s", (zone, day, first, next) => {
    const c = calendar(zone);
    expect(c.range(day, day)).toEqual({ gte: new Date(first), lt: new Date(next) });
    expect(c.range(day)).toEqual({ gte: new Date(first) });
    expect(c.range(undefined, day)).toEqual({ lt: new Date(next) });
    expect(c.dateOf(new Date(new Date(next).getTime() - 1))).toBe(day);
  });
  it.each([
    ["0000-01-01", undefined, "INVALID_DATE", "from"],
    ["2023-02-29", undefined, "INVALID_DATE", "from"],
    [undefined, "2026-04-31", "INVALID_DATE", "to"],
    ["2026-11-26", "2026-11-25", "REVERSED_RANGE", "to"],
  ] as const)("reports the input field for %s through %s", (from, to, code, field) => {
    try {
      validateRange(from, to);
    } catch (error) {
      expect(error).toMatchObject({ code, field });
      return;
    }
    throw new Error("Invalid range was accepted");
  });
});
