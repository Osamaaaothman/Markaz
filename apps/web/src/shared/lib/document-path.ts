// Only real detail routes are linked; unknown document kinds remain plain text.
export function documentPath(kind: string, id: string): string | null {
  const paths: Record<string, string> = {
    purchase_order: "/purchasing/orders/",
    goods_receipt: "/inventory/goods-receipts/",
    goods_return: "/purchasing/returns/",
    supplier_invoice: "/purchasing/invoices/",
    sales_order: "/sales/orders/",
    sales_invoice: "/sales/invoices/",
    stock_issue: "/inventory/stock-issues/",
    stock_count: "/inventory/stock-counts/",
    payment: "/payments/",
    hr_payment: "/hr/payments/",
    payroll_run: "/hr/payroll-runs/",
    fixed_asset_capitalization: "/fixed-assets/",
    fixed_asset_opening: "/fixed-assets/",
    depreciation_run: "/fixed-assets/depreciation-runs/",
    depreciation_run_reversal: "/fixed-assets/depreciation-runs/",
  };
  const dialogs: Record<string, string> = {
    quotation: "/sales/quotations",
    purchase_request: "/purchasing/requests",
    journal_entry: "/accounting/journal-entries",
  };
  return paths[kind]
    ? `${paths[kind]}${encodeURIComponent(id)}`
    : dialogs[kind]
      ? `${dialogs[kind]}?view=${encodeURIComponent(id)}`
      : null;
}

export interface SearchRecord {
  kind: string;
  id: string;
  title: string;
  titleAr?: string;
  partyKind?: string;
}

export function recordPath({ kind, id, partyKind }: SearchRecord): string | null {
  const params = new URLSearchParams({ view: id });
  if (kind === "party") {
    params.set("kind", partyKind ?? "OTHER");
    return "/parties?" + params.toString();
  }
  if (kind === "item") return "/inventory/items?" + params.toString();
  if (kind === "account") return "/accounting/account-statement?account=" + encodeURIComponent(id);
  return documentPath(kind, id);
}

// Router history state may also come from a different page or a restored browser session.
export function cameFrom(state: unknown, key: "fromReport" | "fromSearch" | "fromLedger"): boolean {
  return typeof state === "object" && state !== null && Object.hasOwn(state, key) && Reflect.get(state, key) === true;
}
