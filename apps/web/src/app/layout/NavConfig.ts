export interface NavItem {
  readonly to: string;
  readonly labelKey: string;
  readonly icon: string;
  // Any one of these permissions is enough to show the entry (and open the page). No list
  // means the page is open to every signed-in user. These mirror the read permission of the
  // API each page calls, so a page is hidden exactly when its data request would be refused.
  readonly permissions?: readonly string[];
  // Section heading it sits under in the sidebar (a translation key under `nav.groups`); no group = top of the list.
  readonly groupKey?: string;
  // Which purchasing count to show as a badge beside the label (see usePurchasingCounts).
  readonly badge?: "review" | "orders";
}

// One place to add a nav entry as new modules land (M4+) — docs/08-FRONTEND-I18N-RULES.md
// §1 "one folder per domain area." Every label is a translation key, never literal text.
// One icon per sidebar section, shown beside the section heading (and alone when the sidebar is collapsed to
// icons, where the heading text is hidden). Keyed by the same translation key as `NavItem.groupKey`.
export const GROUP_ICONS: Readonly<Record<string, string>> = {
  "nav.groups.accounting": "pi pi-calculator",
  "nav.groups.masterData": "pi pi-database",
  "nav.groups.inventory": "pi pi-warehouse",
  "nav.groups.purchasing": "pi pi-truck",
  "nav.groups.sales": "pi pi-shopping-bag",
  "nav.groups.payments": "pi pi-credit-card",
  "nav.groups.hr": "pi pi-briefcase",
  "nav.groups.fixedAssets": "pi pi-building-columns",
  "nav.groups.documents": "pi pi-folder-open",
  "nav.groups.settings": "pi pi-cog",
};

// A section added later without an icon still gets a sensible one rather than a blank space.
export const DEFAULT_GROUP_ICON = "pi pi-folder";

export const NAV_ITEMS: NavItem[] = [
  { to: "/", labelKey: "nav.dashboard", icon: "pi pi-home" },
  { to: "/assistant", labelKey: "nav.assistant", icon: "pi pi-sparkles", permissions: ["ai_assistant:use"] },
  { to: "/setup", labelKey: "nav.setup", icon: "pi pi-list-check", permissions: ["account_mapping:read"] },
  { to: "/accounting/chart-of-accounts", labelKey: "nav.chartOfAccounts", icon: "pi pi-sitemap", permissions: ["account:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/journal-entries", labelKey: "nav.journalEntries", icon: "pi pi-book", permissions: ["journal_entry:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/account-statement", labelKey: "nav.accountStatement", icon: "pi pi-list", permissions: ["journal_entry:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/trial-balance", labelKey: "nav.trialBalance", icon: "pi pi-chart-bar", permissions: ["trial_balance:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/balance-sheet", labelKey: "nav.balanceSheet", icon: "pi pi-wallet", permissions: ["balance_sheet:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/income-statement", labelKey: "nav.incomeStatement", icon: "pi pi-chart-line", permissions: ["income_statement:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/cash-flow", labelKey: "nav.cashFlow", icon: "pi pi-arrows-h", permissions: ["income_statement:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/aging", labelKey: "nav.aging", icon: "pi pi-clock", permissions: ["aging_report:read"], groupKey: "nav.groups.accounting" },
  { to: "/accounting/party-statement", labelKey: "nav.partyStatement", icon: "pi pi-id-card", permissions: ["party_statement:read"], groupKey: "nav.groups.accounting" },
  { to: "/parties", labelKey: "nav.parties", icon: "pi pi-address-book", permissions: ["party:read"], groupKey: "nav.groups.masterData" },
  { to: "/inventory/warehouses", labelKey: "nav.warehouses", icon: "pi pi-building", permissions: ["warehouse:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/items", labelKey: "nav.items", icon: "pi pi-box", permissions: ["item:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/stock-levels", labelKey: "nav.stockLevels", icon: "pi pi-chart-bar", permissions: ["stock:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/movements", labelKey: "nav.stockMovements", icon: "pi pi-history", permissions: ["stock:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/goods-receipts", labelKey: "nav.goodsReceipt", icon: "pi pi-download", permissions: ["goods_receipt:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/stock-issues", labelKey: "nav.stockIssue", icon: "pi pi-upload", permissions: ["stock_issue:read"], groupKey: "nav.groups.inventory" },
  { to: "/inventory/stock-counts", labelKey: "nav.stockCount", icon: "pi pi-check-square", permissions: ["stock_count:read"], groupKey: "nav.groups.inventory" },
  { to: "/hr/employees", labelKey: "nav.employees", icon: "pi pi-id-card", permissions: ["employee:read"], groupKey: "nav.groups.hr" },
  { to: "/hr/allowance-types", labelKey: "nav.allowanceTypes", icon: "pi pi-tags", permissions: ["employee:read"], groupKey: "nav.groups.hr" },
  { to: "/hr/payments", labelKey: "nav.hrPayments", icon: "pi pi-money-bill", permissions: ["hr_payment:read"], groupKey: "nav.groups.hr" },
  { to: "/hr/payroll-runs", labelKey: "nav.payrollRuns", icon: "pi pi-wallet", permissions: ["payroll_run:read"], groupKey: "nav.groups.hr" },
  { to: "/fixed-assets", labelKey: "nav.fixedAssets", icon: "pi pi-car", permissions: ["fixed_asset:read"], groupKey: "nav.groups.fixedAssets" },
  { to: "/fixed-assets/depreciation-runs", labelKey: "nav.depreciationRuns", icon: "pi pi-calendar-minus", permissions: ["depreciation_run:read"], groupKey: "nav.groups.fixedAssets" },
  { to: "/fixed-assets/reports", labelKey: "nav.fixedAssetReports", icon: "pi pi-chart-pie", permissions: ["fixed_asset:read"], groupKey: "nav.groups.fixedAssets" },
  { to: "/fixed-assets/categories", labelKey: "nav.assetCategories", icon: "pi pi-tags", permissions: ["fixed_asset_category:read"], groupKey: "nav.groups.fixedAssets" },
  { to: "/purchasing/requests", labelKey: "nav.purchaseRequests", icon: "pi pi-inbox", permissions: ["purchase_request:read"], groupKey: "nav.groups.purchasing" },
  { to: "/purchasing/review", labelKey: "nav.purchaseReview", icon: "pi pi-check-square", permissions: ["purchase_request:review"], groupKey: "nav.groups.purchasing", badge: "review" },
  { to: "/purchasing/orders", labelKey: "nav.purchaseOrders", icon: "pi pi-shopping-cart", permissions: ["purchase_order:read"], groupKey: "nav.groups.purchasing", badge: "orders" },
  { to: "/purchasing/receiving", labelKey: "nav.goodsReceiving", icon: "pi pi-download", permissions: ["goods_receipt:create"], groupKey: "nav.groups.purchasing" },
  { to: "/purchasing/returns", labelKey: "nav.goodsReturns", icon: "pi pi-replay", permissions: ["supplier_invoice:read"], groupKey: "nav.groups.purchasing" },
  { to: "/purchasing/invoices", labelKey: "nav.supplierInvoices", icon: "pi pi-receipt", permissions: ["supplier_invoice:read"], groupKey: "nav.groups.purchasing" },
  { to: "/sales/quotations", labelKey: "nav.quotations", icon: "pi pi-file-edit", permissions: ["quotation:read"], groupKey: "nav.groups.sales" },
  { to: "/sales/orders", labelKey: "nav.salesOrders", icon: "pi pi-shopping-bag", permissions: ["sales_order:read"], groupKey: "nav.groups.sales" },
  { to: "/sales/delivery-notes", labelKey: "nav.deliveryNotes", icon: "pi pi-send", permissions: ["sales_delivery_note:read"], groupKey: "nav.groups.sales" },
  { to: "/sales/invoices", labelKey: "nav.salesInvoices", icon: "pi pi-file", permissions: ["sales_invoice:read"], groupKey: "nav.groups.sales" },
  { to: "/sales/returns", labelKey: "returns.salesTitle", icon: "pi pi-replay", permissions: ["sales_invoice:read"], groupKey: "nav.groups.sales" },
  { to: "/pos", labelKey: "nav.pos", icon: "pi pi-calculator", permissions: ["pos:sell"], groupKey: "nav.groups.sales" },
  { to: "/pos-setup", labelKey: "nav.posAdmin", icon: "pi pi-sliders-h", permissions: ["pos:manage", "pos:read"], groupKey: "nav.groups.sales" },
  { to: "/payments/receipts", labelKey: "nav.receipts", icon: "pi pi-arrow-down-left", permissions: ["payment:read"], groupKey: "nav.groups.payments" },
  { to: "/payments/supplier", labelKey: "nav.supplierPayments", icon: "pi pi-arrow-up-right", permissions: ["payment:read"], groupKey: "nav.groups.payments" },
  { to: "/payments/cash-expenses", labelKey: "nav.cashExpenses", icon: "pi pi-wallet", permissions: ["cash_expense:read"], groupKey: "nav.groups.payments" },
  { to: "/payments/bank-reconciliation", labelKey: "nav.bankReconciliation", icon: "pi pi-check-circle", permissions: ["bank_reconciliation:read"], groupKey: "nav.groups.payments" },
  { to: "/documents", labelKey: "nav.documents", icon: "pi pi-paperclip", permissions: ["attachment:read"], groupKey: "nav.groups.documents" },
  { to: "/documents/drafts", labelKey: "drafts.title", icon: "pi pi-save", groupKey: "nav.groups.documents" },
  { to: "/settings/company", labelKey: "nav.company", icon: "pi pi-building-columns", permissions: ["company:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/users", labelKey: "nav.usersRoles", icon: "pi pi-users", permissions: ["user:read", "role:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/audit-log", labelKey: "nav.auditLog", icon: "pi pi-history", permissions: ["audit_log:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/account-mapping", labelKey: "nav.accountMapping", icon: "pi pi-link", permissions: ["account_mapping:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/tax-codes", labelKey: "nav.taxCodes", icon: "pi pi-percentage", permissions: ["tax_code:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/approvals", labelKey: "nav.approvalLimits", icon: "pi pi-verified", permissions: ["approval_policy:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/credit-control", labelKey: "nav.creditControl", icon: "pi pi-shield", permissions: ["credit_control:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/zatca", labelKey: "nav.zatca", icon: "pi pi-shield", permissions: ["compliance:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/ai", labelKey: "nav.aiSettings", icon: "pi pi-sparkles", permissions: ["ai_settings:manage"], groupKey: "nav.groups.settings" },
  { to: "/settings/ai-tokens", labelKey: "nav.aiAccessTokens", icon: "pi pi-key", permissions: ["ai_assistant:use"], groupKey: "nav.groups.settings" },
  { to: "/settings/addons", labelKey: "nav.addons", icon: "pi pi-th-large", permissions: ["addon:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/bots", labelKey: "nav.chatBots", icon: "pi pi-comments", permissions: ["bot_connection:read"], groupKey: "nav.groups.settings" },
  { to: "/settings/my-bots", labelKey: "nav.myChatBots", icon: "pi pi-send", groupKey: "nav.groups.settings" },
  { to: "/settings/interface", labelKey: "nav.interface", icon: "pi pi-sliders-h", groupKey: "nav.groups.settings" },
];

// Every group key, in NavConfig's own order — the default sidebar section order, and the full set a
// user's saved groupOrder (layout-store.ts) is reordered against. A group added here later has no saved
// position yet, so sortGroups appends it at the end rather than hiding it.
export const SIDEBAR_GROUPS: readonly string[] = Array.from(new Set(NAV_ITEMS.map((item) => item.groupKey).filter((key): key is string => key !== undefined)));

// Orders `groupKeys` by the user's saved preference, falling back to NavConfig's built-in order for any
// key missing from `savedOrder` (new groups, or before the user has ever reordered anything).
export function sortGroups(groupKeys: readonly string[], savedOrder: readonly string[]): string[] {
  const rank = (key: string): number => {
    const saved = savedOrder.indexOf(key);
    if (saved !== -1) return saved;
    return savedOrder.length + SIDEBAR_GROUPS.indexOf(key);
  };
  return [...groupKeys].sort((a, b) => rank(a) - rank(b));
}
