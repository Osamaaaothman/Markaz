import { cameFrom } from "../../shared/lib/document-path";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExportButtons } from "../../shared/ui/ExportButtons";
import { Calendar } from "primereact/calendar";
import { DataGrid } from "../../shared/ui/DataGrid";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { formatCalendarDate, toDateOnlyIsoString } from "../../shared/lib/format-date";
import { formatMoney } from "../../shared/lib/money";
import { exportFile } from "./export-report";
import { CreatedDialog, type CreatedInfo } from "../../shared/ui/CreatedDialog";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { JournalEntryDetailDialog } from "./JournalEntryDetailDialog";
import { JournalEntryForm } from "./JournalEntryForm";
import { useJournalEntries, type JournalEntrySummary } from "./use-journal-entries";
import { AttachmentsButton } from "../attachments/AttachmentsButton";

export function JournalEntriesPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { canAll } = usePermissions();
  const [filterRange, setFilterRange] = useState<{ from: Date | null; to: Date | null }>({ from: null, to: null });
  const filter = {
    ...(filterRange.from ? { from: toDateOnlyIsoString(filterRange.from) } : {}),
    ...(filterRange.to ? { to: toDateOnlyIsoString(filterRange.to) } : {}),
  };
  const { data, isPending, isError, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError, refetch } = useJournalEntries(filter);
  const [draftParams, setDraftParams] = useSearchParams();
  const [formVisible, setFormVisible] = useState(draftParams.has("draft"));
  const closeForm = (): void => { setFormVisible(false); setDraftParams((previous) => { const next = new URLSearchParams(previous); next.delete("draft"); return next; }, { replace: true }); };
  const origin = useLocation();
  const back = useNavigate();
  const selectedEntryId = draftParams.get("view");
  const setSelectedEntryId = (id: string | null): void => { setDraftParams((previous) => { const next = new URLSearchParams(previous); if (id) next.set("view", id); else next.delete("view"); return next; }); };
  const [created, setCreated] = useState<CreatedInfo | null>(null);

  const entries = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <div className="erp-page">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("accounting.journalEntries.title")}</h1>
          <p className="erp-page__subtitle">{t("accounting.journalEntries.subtitle")}</p>
        </div>
        {/* The entry form loads the account list and the fiscal periods, so creating one
            also needs those two read permissions — not just journal_entry:create. */}
        <div className="erp-page__header-actions">
          <ExportButtons
            options={[{
              format: "csv",
              label: t("accounting.journalEntries.exportCsv"),
              run: () => exportFile("/v1/journal-entries/export", { ...filter }, "journal-lines.csv"),
            }]}
          />
          <PermissionButton
            allowed={canAll(["journal_entry:create", "account:read", "fiscal_period:read"])}
            label={t("accounting.journalEntries.new")}
            icon="pi pi-plus"
            onClick={() => setFormVisible(true)}
          />
        </div>
      </div>

      <div className="erp-form__row">
        <div className="erp-field">
          <label htmlFor="journalEntriesFrom">{t("accounting.journalEntries.filterFrom")}</label>
          <Calendar
            inputId="journalEntriesFrom"
            value={filterRange.from}
            onChange={(e) => setFilterRange((prev) => ({ ...prev, from: e.value ?? null }))}
            dateFormat="yy-mm-dd"
            showButtonBar
          />
        </div>
        <div className="erp-field">
          <label htmlFor="journalEntriesTo">{t("accounting.journalEntries.filterTo")}</label>
          <Calendar
            inputId="journalEntriesTo"
            value={filterRange.to}
            onChange={(e) => setFilterRange((prev) => ({ ...prev, to: e.value ?? null }))}
            dateFormat="yy-mm-dd"
            showButtonBar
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
      ) : entries.length === 0 ? (
        <p className="erp-page__empty">{t("status.empty")}</p>
      ) : (
        <>
          <DataGrid more={{ hasMore: hasNextPage, loading: isFetchingNextPage, error: isFetchNextPageError, onLoadMore: () => void fetchNextPage() }}
            value={entries}
            className="erp-table erp-table--clickable-rows"
            stripedRows
            showGridlines
            size="small"
            onRowClick={(e) => setSelectedEntryId((e.data as JournalEntrySummary).id)}
          >
            <Column field="ledgerNumber" header="#" style={{ width: "8rem" }} />
            <Column
              field="entryDate"
              header={t("accounting.journalEntries.entryDate")}
              body={(row: JournalEntrySummary) => formatCalendarDate(row.entryDate, i18n.language)}
            />
            <Column
              field="sourceDocumentType"
              header={t("accounting.journalEntries.sourceDocumentType")}
              body={(row: JournalEntrySummary) => t(`accounting.journalEntries.sourceTypes.${row.sourceDocumentType}`, { defaultValue: row.sourceDocumentType })}
            />
            <Column
              field="totalDebit"
              header={t("accounting.journalEntries.totalDebit")}
              align="right"
              alignHeader="right"
              body={(row: JournalEntrySummary) => formatMoney(row.totalDebit, row.currency)}
            />
            <Column
              field="isReversal"
              header=""
              body={(row: JournalEntrySummary) =>
                row.isReversal ? <Tag value={t("actions.reverse")} severity="warning" /> : null
              }
              style={{ width: "8rem" }}
            />
            <Column header="" style={{ width: "4rem" }} body={(row: JournalEntrySummary) => <AttachmentsButton ownerType="JOURNAL_ENTRY" ownerId={row.id} label={row.number} />} />
          </DataGrid>
        </>
      )}

      {formVisible ? <JournalEntryForm visible={formVisible} onHide={closeForm} onCreated={(info, entryId) => setCreated({ ...info, onOpen: () => setSelectedEntryId(entryId) })} /> : null}
      <CreatedDialog info={created} onHide={() => setCreated(null)} />
      <JournalEntryDetailDialog entryId={selectedEntryId} onHide={() => cameFrom(origin.state, "fromLedger") || cameFrom(origin.state, "fromSearch") ? void back(-1) : setSelectedEntryId(null)} />
    </div>
  );
}
