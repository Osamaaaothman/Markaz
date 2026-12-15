import { Link } from "react-router-dom";
import { usePermissions } from "../../shared/auth/use-permissions";
import { documentPath } from "../../shared/lib/document-path";
import { useTranslation } from "react-i18next";
import { Column } from "primereact/column";
import { DataTable } from "primereact/datatable";
import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { formatCalendarDate } from "../../shared/lib/format-date";
import { formatMoney } from "../../shared/lib/money";
import { localizedName } from "../../shared/lib/localized-name";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { useAccountLabel, useAccountLabelKey } from "./use-account-label";
import { useJournalEntry, type JournalEntryLineDetail } from "./use-journal-entries";
import { AttachmentsPanel } from "../attachments/AttachmentsPanel";

export function JournalEntryDetailDialog({
  entryId,
  onHide,
}: {
  entryId: string | null;
  onHide: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data: entry, isPending, isError, refetch } = useJournalEntry(entryId);
  const { can } = usePermissions();
  const sourceType = entry?.sourceDocumentType;
  const kind = sourceType === "customer_receipt" || sourceType === "supplier_payment" ? "payment" : sourceType;
  const permission = kind === "goods_return" ? "supplier_invoice" : kind;
  const sourcePath = kind && entry?.sourceDocumentId && can(permission + ":read")
    ? documentPath(kind, entry.sourceDocumentId)
    : null;
  const sourceLabel = sourceType
    ? t(`accounting.journalEntries.sourceTypes.${sourceType}`, { defaultValue: sourceType })
    : null;
  const accountLabel = useAccountLabel();
  const labelKey = useAccountLabelKey();

  return (
    <Dialog
      header={entry ? `${t("accounting.journalEntries.details")} — ${entry.number}` : t("accounting.journalEntries.details")}
      visible={entryId !== null}
      onHide={onHide}
      className="erp-dialog erp-dialog--wide"
      modal
    >
      {isPending ? (
        <PageSkeleton />
      ) : isError || !entry ? (
        <div role="alert"><p className="erp-page__error">{t("accounting.journalEntries.loadError")}</p><button type="button" className="erp-button-link" onClick={() => void refetch()}>{t("actions.retry")}</button></div>
      ) : (
        <div className="erp-form">
          {entry.isReversal ? (
            <Tag
              severity="warning"
              value={t("accounting.journalEntries.reversalOf", { number: entry.reversalOfEntryNumber })}
            />
          ) : null}

          <div className="erp-form__row">
            <div className="erp-field">
              <label>{t("accounting.journalEntries.entryDate")}</label>
              <p>{formatCalendarDate(entry.entryDate, i18n.language)}</p>
            </div>
            <div className="erp-field">
              <label>{t("accounting.journalEntries.postingDate")}</label>
              <p>{formatCalendarDate(entry.postingDate, i18n.language)}</p>
            </div>
            <div className="erp-field">
              <label>{t("accounting.journalEntries.currency")}</label>
              <p>{entry.currency}</p>
            </div>
            {entry.exchangeRate ? (
              <div className="erp-field">
                <label>{t("accounting.journalEntries.exchangeRate")}</label>
                <p>{entry.exchangeRate}</p>
              </div>
            ) : null}
          </div>

          {/* A manual entry has only its own number. The source document is shown only when the entry came from one
              (an invoice, a receipt...), never as a second raw id. */}
          {entry.sourceDocumentType !== "manual" ? (
            <div className="erp-form__row">
              <div className="erp-field">
                <label>{t("accounting.journalEntries.sourceDocumentType")}</label>
                <p>{sourcePath ? <Link className="mk-drill" to={sourcePath}>{sourceLabel}</Link> : sourceLabel}</p>
              </div>
            </div>
          ) : null}

          <DataTable key={labelKey} value={[...entry.lines]} className="erp-table" size="small" showGridlines>
            <Column
              header={t("accounting.journalEntries.account")}
              body={(row: JournalEntryLineDetail) => `${row.accountCode} — ${accountLabel(row.accountId, row.accountName)}`}
            />
            <Column header={t("accounting.journalEntries.description")} field="description" />
            {entry.lines.some((line) => line.costCenter) ? <Column header={t("cashExpenses.costCenter")} body={(row: JournalEntryLineDetail) => row.costCenter ? `${row.costCenter.code} — ${localizedName(row.costCenter, i18n.language)}` : ""} /> : null}
            <Column
              header={t("accounting.journalEntries.debit")}
              align="right"
              alignHeader="right"
              body={(row: JournalEntryLineDetail) => formatMoney(row.debit, entry.currency)}
            />
            <Column
              header={t("accounting.journalEntries.credit")}
              align="right"
              alignHeader="right"
              body={(row: JournalEntryLineDetail) => formatMoney(row.credit, entry.currency)}
            />
          </DataTable>

          <div className="erp-form__row" style={{ justifyContent: "flex-end", gap: "2rem" }}>
            <p>
              <strong>{t("accounting.journalEntries.totalDebit")}:</strong> {formatMoney(entry.totalDebit, entry.currency)}
            </p>
            <p>
              <strong>{t("accounting.journalEntries.totalCredit")}:</strong> {formatMoney(entry.totalCredit, entry.currency)}
            </p>
          </div>

          <h3 className="erp-form__section-title">{t("attachments.title")}</h3>
          <AttachmentsPanel ownerType="JOURNAL_ENTRY" ownerId={entry.id} />
        </div>
      )}
    </Dialog>
  );
}
