import type { PrismaClient } from "@erp/db";

export class ToolInputError extends Error {
  constructor(
    readonly code: string,
    readonly field: string,
    readonly candidates?: readonly object[],
  ) {
    super(`${code}: ${field}`);
  }
}

export function validateRange(from?: string, to?: string): void {
  for (const [field, value] of [
    ["from", from],
    ["to", to],
  ] as const) {
    if (value === undefined) continue;
    const parsed = new Date(value + "T00:00:00Z");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value.startsWith("0000-") ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    ) {
      throw new ToolInputError("INVALID_DATE", field);
    }
  }
  if (from && to && from > to) throw new ToolInputError("REVERSED_RANGE", "to");
}

export async function companyCalendar(db: PrismaClient, companyId: string) {
  const { timezone } = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { timezone: true },
  });
  return calendar(timezone);
}

export function calendar(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    era: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  function localParts(instant: Date) {
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map(({ type, value }) => [type, value]),
    );
    return {
      year: parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
    };
  }
  function dateOf(instant: Date) {
    const { year, month, day } = localParts(instant);
    return [
      String(year).padStart(4, "0"),
      String(month).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-");
  }
  // Find the first representable instant on or after this local day. Offsets can change at midnight.
  function boundary(iso: string, following: boolean) {
    const utc = new Date(iso + "T00:00:00Z");
    if (following) utc.setUTCDate(utc.getUTCDate() + 1);
    const target = utc.getUTCFullYear() * 10000 + (utc.getUTCMonth() + 1) * 100 + utc.getUTCDate();
    let lo = utc.getTime() - 36 * 3600000;
    let hi = utc.getTime() + 36 * 3600000;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      const { year, month, day } = localParts(new Date(mid));
      if (year * 10000 + month * 100 + day < target) lo = mid + 1;
      else hi = mid;
    }
    return new Date(lo);
  }
  return {
    dateOf,
    range(from?: string, to?: string) {
      validateRange(from, to);
      return {
        ...(from ? { gte: boundary(from, false) } : {}),
        ...(to ? { lt: boundary(to, true) } : {}),
      };
    },
  };
}
