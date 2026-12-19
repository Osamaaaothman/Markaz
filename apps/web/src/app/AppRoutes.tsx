import { lazy, Suspense } from "react";
import { PageSkeleton } from "../shared/ui/PageSkeleton";
import { SplashGate } from "../shared/ui/SplashGate";
import { Navigate, Route, Routes } from "react-router-dom";
const PosPage = lazy(() => import("../features/pos/PosPage").then((module) => ({ default: module.PosPage })));
const PosAdminPage = lazy(() => import("../features/pos/PosAdminPage").then((module) => ({ default: module.PosAdminPage })));
const PublicReceiptPage = lazy(() => import("../features/pos/PublicPages").then((module) => ({ default: module.PublicReceiptPage })));
const CustomerDisplayPage = lazy(() => import("../features/pos/PublicPages").then((module) => ({ default: module.CustomerDisplayPage })));
const DraftsPage = lazy(() => import("../features/documents/DraftsPage").then((module) => ({ default: module.DraftsPage })));
const LoginPage = lazy(() => import("../features/auth/LoginPage").then((module) => ({ default: module.LoginPage })));
const DashboardPage = lazy(() => import("../features/dashboard/DashboardPage").then((module) => ({ default: module.DashboardPage })));
const DesignSystemPage = lazy(() => import("../features/design-system/DesignSystemPage").then((module) => ({ default: module.DesignSystemPage })));
const ChartOfAccountsPage = lazy(() => import("../features/accounting/ChartOfAccountsPage").then((module) => ({ default: module.ChartOfAccountsPage })));
const AccountStatementPage = lazy(() => import("../features/accounting/AccountStatementPage").then((module) => ({ default: module.AccountStatementPage })));
const TrialBalancePage = lazy(() => import("../features/accounting/TrialBalancePage").then((module) => ({ default: module.TrialBalancePage })));
const BalanceSheetPage = lazy(() => import("../features/accounting/BalanceSheetPage").then((module) => ({ default: module.BalanceSheetPage })));
const IncomeStatementPage = lazy(() => import("../features/accounting/IncomeStatementPage").then((module) => ({ default: module.IncomeStatementPage })));
const CashFlowPage = lazy(() => import("../features/accounting/CashFlowPage").then((module) => ({ default: module.CashFlowPage })));
const JournalEntriesPage = lazy(() => import("../features/accounting/JournalEntriesPage").then((module) => ({ default: module.JournalEntriesPage })));
const PartiesPage = lazy(() => import("../features/parties/PartiesPage").then((module) => ({ default: module.PartiesPage })));
const SetupPage = lazy(() => import("../features/setup/SetupPage").then((module) => ({ default: module.SetupPage })));
const AuditLogPage = lazy(() => import("../features/audit/AuditLogPage").then((module) => ({ default: module.AuditLogPage })));
const AccountMappingPage = lazy(() => import("../features/inventory/AccountMappingPage").then((module) => ({ default: module.AccountMappingPage })));
const GoodsReceiptDetailPage = lazy(() => import("../features/inventory/GoodsReceiptDetailPage").then((module) => ({ default: module.GoodsReceiptDetailPage })));
const GoodsReceiptsPage = lazy(() => import("../features/inventory/GoodsReceiptsPage").then((module) => ({ default: module.GoodsReceiptsPage })));
const StockIssueDetailPage = lazy(() => import("../features/inventory/StockIssueDetailPage").then((module) => ({ default: module.StockIssueDetailPage })));
const StockIssuesPage = lazy(() => import("../features/inventory/StockIssuesPage").then((module) => ({ default: module.StockIssuesPage })));
const GoodsReceivingPage = lazy(() => import("../features/purchasing/GoodsReceivingPage").then((module) => ({ default: module.GoodsReceivingPage })));
const GoodsReceiptPage = lazy(() => import("../features/inventory/GoodsReceiptPage").then((module) => ({ default: module.GoodsReceiptPage })));
const ItemsPage = lazy(() => import("../features/inventory/ItemsPage").then((module) => ({ default: module.ItemsPage })));
const StockCountDetailPage = lazy(() => import("../features/inventory/StockCountDetailPage").then((module) => ({ default: module.StockCountDetailPage })));
const StockCountPage = lazy(() => import("../features/inventory/StockCountPage").then((module) => ({ default: module.StockCountPage })));
const StockIssuePage = lazy(() => import("../features/inventory/StockIssuePage").then((module) => ({ default: module.StockIssuePage })));
const StockLevelsPage = lazy(() => import("../features/inventory/StockLevelsPage").then((module) => ({ default: module.StockLevelsPage })));
const StockMovementsPage = lazy(() => import("../features/inventory/StockMovementsPage").then((module) => ({ default: module.StockMovementsPage })));
const WarehousesPage = lazy(() => import("../features/inventory/WarehousesPage").then((module) => ({ default: module.WarehousesPage })));
const ApprovalPolicyPage = lazy(() => import("../features/purchasing/ApprovalPolicyPage").then((module) => ({ default: module.ApprovalPolicyPage })));
const CompliancePage = lazy(() => import("../features/compliance/CompliancePage").then((module) => ({ default: module.CompliancePage })));
const SupplierInvoiceFormPage = lazy(() => import("../features/purchasing/SupplierInvoiceFormPage").then((module) => ({ default: module.SupplierInvoiceFormPage })));
const SupplierInvoicesPage = lazy(() => import("../features/purchasing/SupplierInvoicesPage").then((module) => ({ default: module.SupplierInvoicesPage })));
const TaxCodesPage = lazy(() => import("../features/purchasing/TaxCodesPage").then((module) => ({ default: module.TaxCodesPage })));
const GoodsReturnDetailPage = lazy(() => import("../features/purchasing/GoodsReturnDetailPage").then((module) => ({ default: module.GoodsReturnDetailPage })));
const GoodsReturnsPage = lazy(() => import("../features/purchasing/GoodsReturnsPage").then((module) => ({ default: module.GoodsReturnsPage })));
const SupplierInvoiceDetailPage = lazy(() => import("../features/purchasing/SupplierInvoiceDetailPage").then((module) => ({ default: module.SupplierInvoiceDetailPage })));
const PurchaseOrderDetailPage = lazy(() => import("../features/purchasing/PurchaseOrderDetailPage").then((module) => ({ default: module.PurchaseOrderDetailPage })));
const PurchaseOrderFormPage = lazy(() => import("../features/purchasing/PurchaseOrderFormPage").then((module) => ({ default: module.PurchaseOrderFormPage })));
const PurchaseOrdersPage = lazy(() => import("../features/purchasing/PurchaseOrdersPage").then((module) => ({ default: module.PurchaseOrdersPage })));
const PurchaseRequestReviewPage = lazy(() => import("../features/purchasing/PurchaseRequestReviewPage").then((module) => ({ default: module.PurchaseRequestReviewPage })));
const PurchaseRequestsPage = lazy(() => import("../features/purchasing/PurchaseRequestsPage").then((module) => ({ default: module.PurchaseRequestsPage })));
const HrPaymentDetailPage = lazy(() => import("../features/hr/HrPaymentDetailPage").then((module) => ({ default: module.HrPaymentDetailPage })));
const HrPaymentsPage = lazy(() => import("../features/hr/HrPaymentsPage").then((module) => ({ default: module.HrPaymentsPage })));
const AllowanceTypesPage = lazy(() => import("../features/hr/AllowanceTypesPage").then((module) => ({ default: module.AllowanceTypesPage })));
const EmployeeDetailPage = lazy(() => import("../features/hr/EmployeeDetailPage").then((module) => ({ default: module.EmployeeDetailPage })));
const EmployeesPage = lazy(() => import("../features/hr/EmployeesPage").then((module) => ({ default: module.EmployeesPage })));
const PayrollRunDetailPage = lazy(() => import("../features/hr/PayrollRunDetailPage").then((module) => ({ default: module.PayrollRunDetailPage })));
const FixedAssetsPage = lazy(() => import("../features/fixed-assets/FixedAssetsPage").then((module) => ({ default: module.FixedAssetsPage })));
const FixedAssetFormPage = lazy(() => import("../features/fixed-assets/FixedAssetFormPage").then((module) => ({ default: module.FixedAssetFormPage })));
const FixedAssetDetailPage = lazy(() => import("../features/fixed-assets/FixedAssetDetailPage").then((module) => ({ default: module.FixedAssetDetailPage })));
const AssetCategoriesPage = lazy(() => import("../features/fixed-assets/AssetCategoriesPage").then((module) => ({ default: module.AssetCategoriesPage })));
const DepreciationRunsPage = lazy(() => import("../features/fixed-assets/DepreciationRunsPage").then((module) => ({ default: module.DepreciationRunsPage })));
const DepreciationRunDetailPage = lazy(() => import("../features/fixed-assets/DepreciationRunDetailPage").then((module) => ({ default: module.DepreciationRunDetailPage })));
const FixedAssetReportsPage = lazy(() => import("../features/fixed-assets/FixedAssetReportsPage").then((module) => ({ default: module.FixedAssetReportsPage })));
const PayrollRunsPage = lazy(() => import("../features/hr/PayrollRunsPage").then((module) => ({ default: module.PayrollRunsPage })));
const QuotationsPage = lazy(() => import("../features/sales/QuotationsPage").then((module) => ({ default: module.QuotationsPage })));
const QuotationFormPage = lazy(() => import("../features/sales/SalesDocumentFormPage").then((module) => ({ default: module.QuotationFormPage })));
const SalesInvoiceFormPage = lazy(() => import("../features/sales/SalesDocumentFormPage").then((module) => ({ default: module.SalesInvoiceFormPage })));
const SalesOrderFormPage = lazy(() => import("../features/sales/SalesDocumentFormPage").then((module) => ({ default: module.SalesOrderFormPage })));
const SalesInvoiceDetailPage = lazy(() => import("../features/sales/SalesInvoicesPage").then((module) => ({ default: module.SalesInvoiceDetailPage })));
const SalesInvoicesPage = lazy(() => import("../features/sales/SalesInvoicesPage").then((module) => ({ default: module.SalesInvoicesPage })));
const SalesOrderDetailPage = lazy(() => import("../features/sales/SalesOrdersPage").then((module) => ({ default: module.SalesOrderDetailPage })));
const SalesOrdersPage = lazy(() => import("../features/sales/SalesOrdersPage").then((module) => ({ default: module.SalesOrdersPage })));
const GoodsDeliveryNotesPage = lazy(() => import("../features/sales/GoodsDeliveryNotesPage").then((module) => ({ default: module.GoodsDeliveryNotesPage })));
const GoodsDeliveryNoteDetailPage = lazy(() => import("../features/sales/GoodsDeliveryNotesPage").then((module) => ({ default: module.GoodsDeliveryNoteDetailPage })));
const GoodsDeliveryNoteFormPage = lazy(() => import("../features/sales/GoodsDeliveryNotesPage").then((module) => ({ default: module.GoodsDeliveryNoteFormPage })));
const CustomerReceiptPage = lazy(() => import("../features/payments/PaymentFormPage").then((module) => ({ default: module.CustomerReceiptPage })));
const SupplierPaymentPage = lazy(() => import("../features/payments/PaymentFormPage").then((module) => ({ default: module.SupplierPaymentPage })));
const PaymentDetailPage = lazy(() => import("../features/payments/PaymentDetailPage").then((module) => ({ default: module.PaymentDetailPage })));
const ReceiptsPage = lazy(() => import("../features/payments/PaymentsPage").then((module) => ({ default: module.ReceiptsPage })));
const SupplierPaymentsPage = lazy(() => import("../features/payments/PaymentsPage").then((module) => ({ default: module.SupplierPaymentsPage })));
const SettleReceiptsPage = lazy(() => import("../features/payments/SettlePage").then((module) => ({ default: module.SettleReceiptsPage })));
const SettleSupplierPage = lazy(() => import("../features/payments/SettlePage").then((module) => ({ default: module.SettleSupplierPage })));
const CashExpensesPage = lazy(() => import("../features/payments/CashExpensesPage").then((module) => ({ default: module.CashExpensesPage })));
const CashExpenseFormPage = lazy(() => import("../features/payments/CashExpenseFormPage").then((module) => ({ default: module.CashExpenseFormPage })));
const CashExpenseDetailPage = lazy(() => import("../features/payments/CashExpenseDetailPage").then((module) => ({ default: module.CashExpenseDetailPage })));
const BankReconciliationPage = lazy(() => import("../features/banking/BankReconciliationPage").then((module) => ({ default: module.BankReconciliationPage })));
const CreditControlPage = lazy(() => import("../features/settings/CreditControlPage").then((module) => ({ default: module.CreditControlPage })));
const AgingPage = lazy(() => import("../features/payments/AgingPage").then((module) => ({ default: module.AgingPage })));
const PartyStatementPage = lazy(() => import("../features/payments/PartyStatementPage").then((module) => ({ default: module.PartyStatementPage })));
const UsersPage = lazy(() => import("../features/settings/UsersPage").then((module) => ({ default: module.UsersPage })));
import { AppShell } from "./layout/AppShell";
import { NAV_ITEMS } from "./layout/NavConfig";
import { ProtectedRoute } from "./ProtectedRoute";
import { RequirePermission } from "./RequirePermission";
const DocumentsPage = lazy(() => import("../features/attachments/DocumentsPage").then((module) => ({ default: module.DocumentsPage })));
const CompanyPage = lazy(() => import("../features/settings/CompanyPage").then((module) => ({ default: module.CompanyPage })));
const AddonsPage = lazy(() => import("../features/addons/AddonsPage").then((module) => ({ default: module.AddonsPage })));
const BotsSettingsPage = lazy(() => import("../features/bots/BotsSettingsPage").then((module) => ({ default: module.BotsSettingsPage })));
const AssistantPage = lazy(() => import("../features/ai/AssistantPage").then((module) => ({ default: module.AssistantPage })));
const AiSettingsPage = lazy(() => import("../features/ai/AiSettingsPage").then((module) => ({ default: module.AiSettingsPage })));
const AiAccessTokensPage = lazy(() => import("../features/ai/AiAccessTokensPage").then((module) => ({ default: module.AiAccessTokensPage })));
const MyBotsPage = lazy(() => import("../features/bots/MyBotsPage").then((module) => ({ default: module.MyBotsPage })));
const InterfaceSettingsPage = lazy(() => import("../features/settings/InterfaceSettingsPage").then((module) => ({ default: module.InterfaceSettingsPage })));

// The permissions a route needs come from NAV_ITEMS, so hiding a nav entry and guarding its
// page can never disagree.
function permissionsFor(path: string): readonly string[] {
  return NAV_ITEMS.find((item) => item.to === path)?.permissions ?? [];
}

export function AppRoutes(): React.JSX.Element {
  return (
    <Suspense fallback={<PageSkeleton />}><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/receipts/:token" element={<PublicReceiptPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<RequirePermission anyOf={permissionsFor("/pos")} />}>
          <Route path="/pos" element={<PosPage />} />
          <Route path="/pos/display" element={<CustomerDisplayPage />} />
        </Route>
        <Route element={<AppShell />}>
          <Route element={<RequirePermission anyOf={permissionsFor("/pos-setup")} />}>
            <Route path="/pos-setup" element={<PosAdminPage />} />
          </Route>
          <Route index element={<DashboardPage />} />
          <Route path="/design-system" element={<DesignSystemPage />} />
          <Route path="/documents/drafts" element={<DraftsPage />} />
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/chart-of-accounts")} />}>
            <Route path="/accounting/chart-of-accounts" element={<ChartOfAccountsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/parties")} />}>
            <Route path="/parties" element={<PartiesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/account-statement")} />}>
            <Route path="/accounting/account-statement" element={<AccountStatementPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/trial-balance")} />}>
            <Route path="/accounting/trial-balance" element={<TrialBalancePage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/balance-sheet")} />}>
            <Route path="/accounting/balance-sheet" element={<BalanceSheetPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/income-statement")} />}>
            <Route path="/accounting/income-statement" element={<IncomeStatementPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/cash-flow")} />}>
            <Route path="/accounting/cash-flow" element={<CashFlowPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/journal-entries")} />}>
            <Route path="/accounting/journal-entries" element={<JournalEntriesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/users")} />}>
            <Route path="/settings/users" element={<UsersPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/warehouses")} />}>
            <Route path="/inventory/warehouses" element={<WarehousesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/items")} />}>
            <Route path="/inventory/items" element={<ItemsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/stock-levels")} />}>
            <Route path="/inventory/stock-levels" element={<StockLevelsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/movements")} />}>
            <Route path="/inventory/movements" element={<StockMovementsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/goods-receipts")} />}>
            <Route path="/inventory/goods-receipts" element={<GoodsReceiptsPage />} />
            <Route path="/inventory/goods-receipts/:id" element={<GoodsReceiptDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["goods_receipt:create"]} />}>
            <Route path="/purchasing/receiving" element={<GoodsReceivingPage />} />
            <Route path="/inventory/goods-receipts/new" element={<GoodsReceiptPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/stock-issues")} />}>
            <Route path="/inventory/stock-issues" element={<StockIssuesPage />} />
            <Route path="/inventory/stock-issues/:id" element={<StockIssueDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["stock_issue:create"]} />}>
            <Route path="/inventory/stock-issues/new" element={<StockIssuePage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/inventory/stock-counts")} />}>
            <Route path="/inventory/stock-counts" element={<StockCountPage />} />
            <Route path="/inventory/stock-counts/:id" element={<StockCountDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/hr/employees")} />}>
            <Route path="/hr/employees" element={<EmployeesPage />} />
            <Route path="/hr/employees/:id" element={<EmployeeDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/setup")} />}>
            <Route path="/setup" element={<SetupPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/hr/payments")} />}>
            <Route path="/hr/payments" element={<HrPaymentsPage />} />
            <Route path="/hr/payments/:id" element={<HrPaymentDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/hr/allowance-types")} />}>
            <Route path="/hr/allowance-types" element={<AllowanceTypesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/hr/payroll-runs")} />}>
            <Route path="/hr/payroll-runs" element={<PayrollRunsPage />} />
            <Route path="/hr/payroll-runs/:id" element={<PayrollRunDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/fixed-assets/categories")} />}>
            <Route path="/fixed-assets/categories" element={<AssetCategoriesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/fixed-assets/depreciation-runs")} />}>
            <Route path="/fixed-assets/depreciation-runs" element={<DepreciationRunsPage />} />
            <Route path="/fixed-assets/depreciation-runs/:id" element={<DepreciationRunDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/fixed-assets/reports")} />}>
            <Route path="/fixed-assets/reports" element={<FixedAssetReportsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/fixed-assets")} />}>
            <Route path="/fixed-assets" element={<FixedAssetsPage />} />
            <Route path="/fixed-assets/new" element={<FixedAssetFormPage mode="new" />} />
            <Route path="/fixed-assets/opening" element={<FixedAssetFormPage mode="opening" />} />
            <Route path="/fixed-assets/:id/edit" element={<FixedAssetFormPage mode="edit" />} />
            <Route path="/fixed-assets/:id" element={<FixedAssetDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/purchasing/requests")} />}>
            <Route path="/purchasing/requests" element={<PurchaseRequestsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/purchasing/review")} />}>
            <Route path="/purchasing/review" element={<PurchaseRequestReviewPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/purchasing/orders")} />}>
            <Route path="/purchasing/orders" element={<PurchaseOrdersPage />} />
            <Route path="/purchasing/orders/:id" element={<PurchaseOrderDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["purchase_order:create"]} />}>
            <Route path="/purchasing/orders/new" element={<PurchaseOrderFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/purchasing/returns")} />}>
            <Route path="/purchasing/returns" element={<GoodsReturnsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["goods_return:read"]} />}>
            <Route path="/purchasing/returns/:id" element={<GoodsReturnDetailPage />} />

          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/purchasing/invoices")} />}>
            <Route path="/purchasing/invoices" element={<SupplierInvoicesPage />} />
            <Route path="/purchasing/invoices/:id" element={<SupplierInvoiceDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["supplier_invoice:create"]} />}>
            <Route path="/purchasing/invoices/new" element={<SupplierInvoiceFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/company")} />}>
            <Route path="/settings/company" element={<CompanyPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/documents")} />}>
            <Route path="/documents" element={<DocumentsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/tax-codes")} />}>
            <Route path="/settings/tax-codes" element={<TaxCodesPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/sales/quotations")} />}>
            <Route path="/sales/quotations" element={<QuotationsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["quotation:create"]} />}>
            <Route path="/sales/quotations/new" element={<QuotationFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/sales/orders")} />}>
            <Route path="/sales/orders" element={<SalesOrdersPage />} />
            <Route path="/sales/orders/:id" element={<SalesOrderDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["sales_order:create"]} />}>
            <Route path="/sales/orders/new" element={<SalesOrderFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/sales/delivery-notes")} />}>
            <Route path="/sales/delivery-notes" element={<GoodsDeliveryNotesPage />} />
            <Route path="/sales/delivery-notes/:id" element={<GoodsDeliveryNoteDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["sales_delivery_note:create"]} />}>
            <Route path="/sales/delivery-notes/new" element={<GoodsDeliveryNoteFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/sales/invoices")} />}>
            <Route path="/sales/invoices" element={<SalesInvoicesPage />} />
            <Route path="/sales/returns" element={<SalesInvoicesPage returnsOnly />} />
            <Route path="/sales/invoices/:id" element={<SalesInvoiceDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["sales_invoice:create"]} />}>
            <Route path="/sales/invoices/new" element={<SalesInvoiceFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/payments")} />}>
            <Route path="/payments/receipts" element={<ReceiptsPage />} />
            <Route path="/payments/supplier" element={<SupplierPaymentsPage />} />
            <Route path="/payments/:id" element={<PaymentDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["customer_receipt:create"]} />}>
            <Route path="/payments/receipts/new" element={<CustomerReceiptPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["supplier_payment:create"]} />}>
            <Route path="/payments/supplier/new" element={<SupplierPaymentPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["payment:create"]} />}>
            <Route path="/payments/receipts/settle" element={<SettleReceiptsPage />} />
            <Route path="/payments/supplier/settle" element={<SettleSupplierPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/payments/bank-reconciliation")} />}>
            <Route path="/payments/bank-reconciliation" element={<BankReconciliationPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["cash_expense:read"]} />}>
            <Route path="/payments/cash-expenses" element={<CashExpensesPage />} />
            <Route path="/payments/cash-expenses/:id" element={<CashExpenseDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["cash_expense:create"]} />}>
            <Route path="/payments/cash-expenses/new" element={<CashExpenseFormPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/aging")} />}>
            <Route path="/accounting/aging" element={<AgingPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/accounting/party-statement")} />}>
            <Route path="/accounting/party-statement" element={<PartyStatementPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/credit-control")} />}>
            <Route path="/settings/credit-control" element={<CreditControlPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/approvals")} />}>
            <Route path="/settings/approvals" element={<ApprovalPolicyPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/zatca")} />}>
            <Route path="/settings/zatca" element={<CompliancePage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/account-mapping")} />}>
            <Route path="/settings/account-mapping" element={<AccountMappingPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/audit-log")} />}>
            <Route path="/settings/audit-log" element={<AuditLogPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/assistant")} />}>
            <Route path="/assistant" element={<AssistantPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/ai")} />}>
            <Route path="/settings/ai" element={<AiSettingsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/ai-tokens")} />}>
            <Route path="/settings/ai-tokens" element={<AiAccessTokensPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/addons")} />}>
            <Route path="/settings/addons" element={<AddonsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={permissionsFor("/settings/bots")} />}>
            <Route path="/settings/bots" element={<BotsSettingsPage />} />
          </Route>
          <Route path="/settings/my-bots" element={<MyBotsPage />} />
          <Route path="/settings/interface" element={<InterfaceSettingsPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes><SplashGate /></Suspense>
  );
}
