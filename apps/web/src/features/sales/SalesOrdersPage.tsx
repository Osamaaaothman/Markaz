import { Money } from "@erp/shared";
import { remainingQuantity } from "./invoice-sources";
import { DocumentTrail } from "../documents/DocumentTrail";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "primereact/button";
import { Column } from "primereact/column";
import { selectFilter } from "../../shared/ui/column-filters";
import { DataGrid } from "../../shared/ui/DataGrid";
import { Dialog } from "primereact/dialog";
import { DataTable } from "primereact/datatable";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { formatCalendarDate } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { exportReport } from "../accounting/export-report";
import {
  useCancelSalesOrder,
  useConvertQuotation,
  useQuotation,
  useQuotations,
  useSalesOrder,
  useSalesOrders,
  type QuotationSummary,
  type SalesLineView,
  type SalesOrderStatus,
  type SalesOrderSummary,
} from "./use-sales";

const ALL = "ALL";
const STATUSES: readonly SalesOrderStatus[] = ["OPEN", "PARTIALLY_INVOICED", "INVOICED", "CANCELLED"];
const SEVERITY: Record<SalesOrderStatus, "info" | "warning" | "success" | "secondary"> = { OPEN: "info", PARTIALLY_INVOICED: "warning", INVOICED: "success", CANCELLED: "secondary" };

export function SalesOrdersPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [status, setStatus] = useState<SalesOrderStatus | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const { data, isPending, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useSalesOrders(status);
  const rows = data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="erp-page erp-page--wide">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("sales.orders.title")}</h1>
          <p className="erp-page__subtitle">{t("sales.orders.subtitle")}</p>
        </div>
        <div className="erp-page__header-actions">
          <PermissionButton
            allowed={can("sales_order:create")}
            label={t("sales.orders.fromQuotation")}
            icon={i18n.dir() === "rtl" ? "pi pi-arrow-left" : "pi pi-arrow-right"}
            outlined
            onClick={() => setConvertOpen(true)}
          />
          <PermissionButton allowed={can("sales_order:create")} label={t("sales.orders.new")} icon="pi pi-plus" onClick={() => void navigate("/sales/orders/new")} />
        </div>
      </div>

      <div className="coa-toolbar">
        <div className="coa-levels">
          <span className="coa-levels__label">{t("purchasing.status")}</span>
          <Dropdown
            value={status ?? ALL}
            onChange={(e) => setStatus(e.value === ALL ? null : (e.value as SalesOrderStatus))}
            options={[{ label: t("purchasing.allStatuses"), value: ALL }, ...STATUSES.map((s) => ({ label: t(`sales.orders.status.${s}`), value: s }))]}
          />
        </div>
      </div>

      {isPending ? (
        <PageSkeleton />
      ) : isError ? (
        <div className="erp-page">
          <p className="erp-page__error">{t("status.error")}</p>
          <button type="button" className="erp-button-link" onClick={() => void refetch()}>
            {t("actions.retry")}
          </button>
        </div>
      ) : (
        <>
          <DataGrid more={{ hasMore: hasNextPage, loading: isFetchingNextPage, error: isFetchNextPageError, onLoadMore: () => void fetchNextPage() }} emptyAction={{ allowed: can("sales_order:create"), label: t("sales.orders.new"), onClick: () => void navigate("/sales/orders/new") }} value={rows} className="erp-table" stripedRows showGridlines size="small" emptyMessage={t("status.empty")} selectionMode="single" onRowClick={(e) => void navigate(`/sales/orders/${(e.data as SalesOrderSummary).id}`)}>
            <Column field="number" filter header={t("purchasing.number")} style={{ width: "13rem" }} body={(r: SalesOrderSummary) => <span className="coa-code">{r.number}</span>} />
            <Column header={t("sales.customer")} body={(r: SalesOrderSummary) => localizedName({ name: r.customerName, nameAr: r.customerNameAr }, i18n.language)} />
            <Column header={t("sales.orders.date")} style={{ width: "9rem" }} body={(r: SalesOrderSummary) => formatCalendarDate(r.orderDate, i18n.language)} />
            <Column header={t("purchasing.invoices.gross")} align="right" style={{ width: "11rem" }} body={(r: SalesOrderSummary) => formatMoney(r.totalGross, r.currency)} />
            <Column field="status" filter filterMatchMode="equals" filterElement={selectFilter(Object.keys(SEVERITY).map((v) => ({ label: t(`sales.orders.status.${v}`), value: v })), t("table.filterPlaceholder"))} header={t("purchasing.status")} style={{ width: "11rem" }} body={(r: SalesOrderSummary) => <Tag value={t(`sales.orders.status.${r.status}`)} severity={SEVERITY[r.status]} />} />
          </DataGrid>
        </>
      )}
      <ConvertQuotationDialog visible={convertOpen} onHide={() => setConvertOpen(false)} />
    </div>
  );
}

// Starts a sales order from an OPEN quotation the customer accepted. Every line still open on the
// quotation is listed; untick a line or lower its quantity to order only part of it. What is left
// stays open on the quotation for a later order.
function ConvertQuotationDialog({ visible, onHide }: { visible: boolean; onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [quotationId, setQuotationId] = useState("");
  const [picks, setPicks] = useState<Record<string, { included: boolean; quantity: string }>>({});
  const { data } = useQuotations("OPEN");
  const { data: quotation } = useQuotation(quotationId || null);
  const convert = useConvertQuotation(quotationId);
  const quotations = data?.pages.flatMap((p) => p.data) ?? [];

  const reset = (): void => {
    setQuotationId("");
    setPicks({});
    convert.reset();
  };

  // Editable values belong to the row: PrimeReact memoizes cells against row data.
  const rows = (quotation?.id === quotationId ? quotation.lines : [])
    .map((l) => {
      const open = remainingQuantity(l.quantity, l.convertedQuantity);
      const pick = picks[l.id] ?? { included: true, quantity: open };
      return { ...l, open, included: pick.included, orderQuantity: pick.quantity };
    })
    .filter((l) => l.open !== "0");
  const chosen = rows.filter((l) => l.included);
  const lineValid = (l: (typeof rows)[number]): boolean => QTY.test(l.orderQuantity) && /[1-9]/.test(l.orderQuantity) && Money.of(l.orderQuantity, "QTY").compareTo(Money.of(l.open, "QTY")) <= 0;
  const valid = chosen.length > 0 && chosen.every(lineValid);
  const setPick = (id: string, open: string, patch: Partial<{ included: boolean; quantity: string }>): void =>
    setPicks((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { included: true, quantity: open }), ...patch } }));

  return (
    <Dialog header={t("sales.orders.fromQuotation")} visible={visible} onHide={onHide} onShow={reset} className="erp-dialog erp-dialog--wide" modal style={{ width: "min(56rem, 96vw)" }}>
      <div className="erp-form">
        <div className="erp-field">
          <label htmlFor="convertQuotation">{t("sales.quotations.title")}</label>
          <Dropdown
            inputId="convertQuotation"
            value={quotationId || null}
            onChange={(e) => { setQuotationId((e.value as string | null) ?? ""); setPicks({}); convert.reset(); }}
            options={quotations.map((q: QuotationSummary) => ({
              label: `${q.number} — ${localizedName({ name: q.customerName, nameAr: q.customerNameAr }, i18n.language)} — ${formatMoney(q.totalGross, q.currency)}`,
              value: q.id,
            }))}
            filter
            placeholder={t("sales.quotations.title")}
            emptyMessage={t("status.empty")}
          />
        </div>
        {quotationId && rows.length > 0 ? (
          <>
            <p className="erp-field__hint">{t("sales.orders.fromQuotationHint")}</p>
            <DataTable value={rows} dataKey="id" className="erp-table" size="small" showGridlines>
              <Column
                header=""
                style={{ width: "2.5rem" }}
                body={(l: (typeof rows)[number]) => (
                  <input type="checkbox" aria-label={l.description} checked={l.included} onChange={(e) => setPick(l.id, l.open, { included: e.target.checked })} />
                )}
              />
              <Column header={t("sales.description")} body={(l: (typeof rows)[number]) => l.description} />
              <Column header={t("inventory.items.unit")} body={(l: SalesLineView) => l.unitName ?? "—"} />
              <Column header={t("purchasing.quantity")} align="right" style={{ width: "7rem" }} body={(l: (typeof rows)[number]) => trimQty(l.quantity)} />
              <Column header={t("sales.orders.stillOpen")} align="right" style={{ width: "7rem" }} body={(l: (typeof rows)[number]) => l.open} />
              <Column header={t("purchasing.unitPrice")} align="right" style={{ width: "9rem" }} body={(l: (typeof rows)[number]) => formatMoney(l.unitPrice, quotation?.currency ?? "")} />
              <Column
                header={t("sales.orders.orderNow")}
                style={{ width: "9rem" }}
                body={(l: (typeof rows)[number]) => (
                  <InputText
                    dir="ltr"
                    inputMode="decimal"
                    aria-label={`${t("sales.orders.orderNow")}: ${l.description}`}
                    style={{ width: "100%" }}
                    disabled={!l.included}
                    value={l.orderQuantity}
                    className={l.included && !lineValid(l) ? "p-invalid" : ""}
                    onChange={(e) => setPick(l.id, l.open, { quantity: e.target.value })}
                  />
                )}
              />
            </DataTable>
          </>
        ) : null}
        {convert.isError ? <p className="erp-auth-card__error">{t("sales.errors.generic")}</p> : null}
        <div className="erp-form__actions">
          <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
          <Button
            type="button"
            label={t("sales.orders.fromQuotation")}
            disabled={quotationId === "" || !valid}
            loading={convert.isPending}
            onClick={() =>
              convert.mutate(
                chosen.map((l) => ({ quotationLineId: l.id, quantity: l.orderQuantity })),
                { onSuccess: (created) => { onHide(); void navigate(`/sales/orders/${created.id}`); } },
              )
            }
          />
        </div>
      </div>
    </Dialog>
  );
}

const QTY = /^\d{1,15}(\.\d{1,4})?$/;
const trimQty = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

export function SalesOrderDetailPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const { data: order, isPending, isError, refetch } = useSalesOrder(id);
  const cancel = useCancelSalesOrder(id);

  if (isPending) return <PageSkeleton />;
  if (isError || !order) {
    return (
      <div className="erp-page">
        <p className="erp-page__error">{t("status.error")}</p>
        <button type="button" className="erp-button-link" onClick={() => void refetch()}>
          {t("actions.retry")}
        </button>
      </div>
    );
  }
  const canInvoice = order.status === "OPEN" || order.status === "PARTIALLY_INVOICED";

  return (
    <div className="erp-page">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{order.number}</h1>
          <p className="erp-page__subtitle">{localizedName({ name: order.customerName, nameAr: order.customerNameAr }, i18n.language)}</p>
        </div>
        <div className="erp-page__header-actions">
          <Button label={t("actions.print")} icon="pi pi-print" outlined onClick={() => void exportReport(`/v1/sales-orders/${order.id}/pdf`, { lang: i18n.language }, order.number, "print")} />
          <Tag value={t(`sales.orders.status.${order.status}`)} severity={SEVERITY[order.status]} />
          {order.status !== "CANCELLED" ? <PermissionButton allowed={can("sales_delivery_note:create")} label={t("sales.orders.createDeliveryNote")} icon="pi pi-send" outlined onClick={() => void navigate(`/sales/delivery-notes/new?order=${order.id}`)} /> : null}
          {canInvoice ? <PermissionButton allowed={can("sales_invoice:create")} label={t("sales.orders.createInvoice")} icon="pi pi-receipt" onClick={() => void navigate(`/sales/invoices/new?order=${order.id}`)} /> : null}
          {order.status === "OPEN" ? (
            <PermissionButton allowed={can("sales_order:cancel")} label={t("sales.orders.cancel")} icon="pi pi-ban" severity="secondary" outlined loading={cancel.isPending} onClick={() => cancel.mutate(undefined, { onSuccess: () => void navigate("/sales/orders") })} />
          ) : null}
        </div>
      </div>
      {cancel.isError ? <p className="erp-auth-card__error">{t("sales.errors.generic")}</p> : null}
      {order.notes ? <p>{order.notes}</p> : null}

      <DataGrid value={[...order.lines]} className="erp-table" stripedRows showGridlines size="small">
        <Column header={t("sales.description")} body={(l: SalesLineView) => l.description} />
        <Column header={t("inventory.items.unit")} body={(l: SalesLineView) => l.unitName ?? "—"} />
        <Column header={t("purchasing.quantity")} align="right" body={(l: SalesLineView) => l.quantity} />
        <Column header={t("sales.invoices.delivered")} align="right" body={(l: SalesLineView) => l.deliveredQuantity ?? "0.0000"} />
        <Column header={t("sales.invoiced")} align="right" body={(l: SalesLineView) => l.invoicedQuantity ?? "0.0000"} />
        <Column header={t("purchasing.remainingQuantity")} align="right" body={(l: SalesLineView) => remainingQuantity(l.quantity, l.invoicedQuantity)} />
        <Column header={t("purchasing.unitPrice")} align="right" body={(l: SalesLineView) => formatMoney(l.unitPrice, order.currency)} />
        <Column header={t("purchasing.invoices.net")} align="right" body={(l: SalesLineView) => formatMoney(l.netAmount, order.currency)} />
        <Column header={t("purchasing.invoices.tax")} align="right" body={(l: SalesLineView) => formatMoney(l.taxAmount, order.currency)} />
      </DataGrid>
      <div className="erp-table-footer">
        <span>
          {t("purchasing.invoices.gross")}: <strong>{formatMoney(order.totalGross, order.currency)}</strong>
        </span>
      </div>
      <div className="erp-form__actions">
        <Button type="button" label={t("sales.orders.back")} text onClick={() => void navigate("/sales/orders")} />
      </div>
    <DocumentTrail kind="sales_order" id={id} />
    </div>
  );
}
