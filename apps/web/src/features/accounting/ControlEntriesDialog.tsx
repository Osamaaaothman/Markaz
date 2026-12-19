import { Link } from "react-router-dom";
import { linkedRecords } from "../../shared/ui/record-row";
import { useQuery } from "@tanstack/react-query";
import { Column } from "primereact/column";
import { DataTable } from "primereact/datatable";
import { Dialog } from "primereact/dialog";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../shared/api/client";
import { formatMoney } from "../../shared/lib/money";
import { localizedName } from "../../shared/lib/localized-name";

interface ManualControlEntry {
  readonly journalEntryId: string;
  readonly number: string;
  readonly entryDate: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly accountNameAr: string | null;
  readonly controlSource: string;
  readonly debit: string;
  readonly credit: string;
  readonly currency: string;
  readonly overrideReason: string | null;
}

// Manual lines already on control accounts, for the accountant to review. Read only.
export function ControlEntriesDialog({ visible, onHide }: { readonly visible: boolean; readonly onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { data, isPending, isError } = useQuery({
    queryKey: ["journalEntries", "controlAccounts"],
    queryFn: async () => (await apiClient.get<ManualControlEntry[]>("/v1/control-accounts/manual-entries")).data,
    enabled: visible,
  });

  return (
    <Dialog header={t("controlAccounts.report.title")} visible={visible} onHide={onHide} className="erp-dialog" modal style={{ width: "min(70rem, 95vw)" }}>
      <p className="erp-page__subtitle">{t("controlAccounts.report.subtitle")}</p>
      {isError ? <p className="erp-auth-card__error">{t("status.error")}</p> : null}
      <DataTable {...linkedRecords} value={data ?? []} loading={isPending && !isError} emptyMessage={t("controlAccounts.report.empty")} className="erp-table" showGridlines>
        <Column header={t("controlAccounts.report.number")} body={(r: ManualControlEntry) => <Link data-record-link to={"/accounting/journal-entries?view=" + encodeURIComponent(r.journalEntryId)}><bdi>{r.number}</bdi></Link>} />
        <Column header={t("controlAccounts.report.date")} body={(r: ManualControlEntry) => <span dir="ltr">{r.entryDate.slice(0, 10)}</span>} />
        <Column header={t("controlAccounts.report.account")} body={(r: ManualControlEntry) => `${r.accountCode} — ${localizedName({ name: r.accountName, nameAr: r.accountNameAr }, i18n.language)}`} />
        <Column header={t("controlAccounts.report.source")} body={(r: ManualControlEntry) => t(`controlAccounts.sources.${r.controlSource}`)} />
        <Column header={t("accounting.journalEntries.debit")} align="right" body={(r: ManualControlEntry) => <span dir="ltr">{formatMoney(r.debit, r.currency)}</span>} />
        <Column header={t("accounting.journalEntries.credit")} align="right" body={(r: ManualControlEntry) => <span dir="ltr">{formatMoney(r.credit, r.currency)}</span>} />
        <Column header={t("controlAccounts.report.reason")} body={(r: ManualControlEntry) => r.overrideReason ?? "—"} />
      </DataTable>
    </Dialog>
  );
}
