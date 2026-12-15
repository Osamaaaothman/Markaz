import { useLocation, useSearchParams } from "react-router-dom";
import { toDateOnlyIsoString } from "../../shared/lib/format-date";

// Calendar values are local dates. Reject rollover dates such as February 31.
export function calendarDate(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00");
  return Number.isFinite(date.getTime()) && toDateOnlyIsoString(date) === value ? date : null;
}

export function useReportRange() {
  const state: unknown = useLocation().state;
  const [params, setParams] = useSearchParams();
  const range = { from: calendarDate(params.get("from")), to: calendarDate(params.get("to")) };
  function update(key: "account" | "from" | "to", value: string | Date | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, typeof value === "string" ? value : toDateOnlyIsoString(value));
    else next.delete(key);
    setParams(next, { replace: true, state });
  }
  return { range, accountId: params.get("account") ?? "", update };
}
