import { linkedRecords } from "../../shared/ui/record-row";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Calendar } from "primereact/calendar";
import { Column } from "primereact/column";
import { DataTable } from "primereact/datatable";
import { Dialog } from "primereact/dialog";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";
import { formatCalendarDate, toDateOnlyIsoString } from "../../shared/lib/format-date";
import { formatMoney } from "../../shared/lib/money";

interface VatLine {
  readonly id: string;
  readonly cashExpenseId: string | null;
  readonly paymentId: string | null;
  readonly number: string;
  readonly expenseDate: string;
  readonly supplierName: string | null;
  readonly supplierVatNumber: string | null;
  readonly supplierInvoiceNumber: string | null;
  readonly supplierInvoiceDate: string | null;
  readonly net: string;
  readonly tax: string;
  readonly hasAttachment: boolean;
}

interface VatReport {
  readonly lines: readonly VatLine[];
  readonly totalNet: string;
  readonly totalTax: string;
}

// Taxable cash expenses and bank fees by posting date. Reversals are signed by the server.
export function CashVatDialog({ currency, onHide }: { readonly currency: string; readonly onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const withPayments = can("payment:read");
  const today = new Date();
  const [from, setFrom] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [to, setTo] = useState(today);
  const range = { from: toDateOnlyIsoString(from), to: toDateOnlyIsoString(to) };
  const query = useQuery({
    queryKey: ["cashExpenses", "vatLines", range.from, range.to, withPayments],
    queryFn: async () => (await apiClient.get<VatReport>("/v1/cash-expenses/vat-lines", { params: range })).data,
  });
  const money = (value: string): string => formatMoney(value, currency);

  return (
    <Dialog header={t(withPayments ? "cashExpenses.vat.title" : "cashExpenses.vat.cashOnly")} visible onHide={onHide} style={{ width: "min(80rem, 96vw)" }}>
      <div className="erp-form__row">
        <div className="erp-field">
          <label htmlFor="cexVatFrom">{t("cashExpenses.vat.from")}</label>
          <Calendar inputId="cexVatFrom" value={from} dateFormat="yy-mm-dd" onChange={(e) => e.value && setFrom(e.value)} />
        </div>
        <div className="erp-field">
          <label htmlFor="cexVatTo">{t("cashExpenses.vat.to")}</label>
          <Calendar inputId="cexVatTo" value={to} dateFormat="yy-mm-dd" onChange={(e) => e.value && setTo(e.value)} />
        </div>
      </div>
      {query.isError ? <p className="erp-page__error">{t("status.error")}</p> : null}
      <DataTable {...linkedRecords} value={[...(query.data?.lines ?? [])]} loading={query.isPending} className="erp-table" size="small" showGridlines stripedRows emptyMessage={t("status.empty")}>
        <Column header={t("purchasing.number")} body={(r: VatLine) => (
          <>
            <Link data-record-link to={r.paymentId ? `/payments/${r.paymentId}` : `/payments/cash-expenses/${r.cashExpenseId}`} className="coa-code"><bdi>{r.number}</bdi></Link>
            {r.paymentId ? <div>{t("cashExpenses.vat.fee")}</div> : null}
          </>
        )} />
        <Column header={t("cashExpenses.date")} body={(r: VatLine) => formatCalendarDate(r.expenseDate, i18n.language)} />
        <Column header={t("cashExpenses.vat.supplierName")} body={(r: VatLine) => r.supplierName ?? "—"} />
        <Column header={t("cashExpenses.vat.supplierVatNumber")} body={(r: VatLine) => <bdi dir="ltr">{r.supplierVatNumber ?? "—"}</bdi>} />
        <Column header={t("cashExpenses.vat.invoiceNumber")} body={(r: VatLine) => <bdi dir="ltr">{r.supplierInvoiceNumber ?? "—"}</bdi>} />
        <Column header={t("cashExpenses.vat.invoiceDate")} body={(r: VatLine) => (r.supplierInvoiceDate ? formatCalendarDate(r.supplierInvoiceDate, i18n.language) : "—")} />
        <Column header={t("cashExpenses.net")} align="right" body={(r: VatLine) => <bdi dir="ltr">{money(r.net)}</bdi>} />
        <Column header={t("cashExpenses.tax")} align="right" body={(r: VatLine) => <bdi dir="ltr">{money(r.tax)}</bdi>} />
        <Column header={t("cashExpenses.vat.attached")} body={(r: VatLine) => t(r.hasAttachment ? "cashExpenses.vat.yes" : "cashExpenses.vat.no")} />
      </DataTable>
      {query.data ? (
        <div className="erp-lines__totals">
          <span>
            {t("cashExpenses.net")}: <strong><bdi dir="ltr">{money(query.data.totalNet)}</bdi></strong>
          </span>
          <span>
            {t("cashExpenses.tax")}: <strong><bdi dir="ltr">{money(query.data.totalTax)}</bdi></strong>
          </span>
        </div>
      ) : null}
    </Dialog>
  );
}
