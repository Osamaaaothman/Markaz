import { useState } from "react";
import { useTranslation } from "react-i18next";
import { newId, Money } from "@erp/shared";
import { Button } from "primereact/button";
import { Column } from "primereact/column";
import { DataTable } from "primereact/datatable";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Message } from "primereact/message";
import { apiErrorCode } from "../../shared/api/error-code";
import { formatCalendarDate } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { useChartOfAccounts } from "../accounting/use-chart-of-accounts";
import { useCandidates, useCreateBankEntry, useMatch, type LedgerLine, type StatementLine } from "./use-banking";

function LineSummary({ line, currency }: { line: StatementLine; currency: string }): React.JSX.Element {
  const { i18n } = useTranslation();
  return (
    <p>
      {formatCalendarDate(line.date, i18n.language)} · <strong dir="ltr">{formatMoney(line.amount, currency)}</strong> · {line.description}
    </p>
  );
}

const ErrorMessage = ({ error }: { error: unknown }): React.JSX.Element => {
  const { t } = useTranslation();
  return <Message severity="error" text={t([`banking.errors.${apiErrorCode(error) ?? "GENERIC"}`, "banking.errors.GENERIC"])} />;
};

export function MatchDialog({ line, currency, onHide }: { line: StatementLine; currency: string; onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const candidates = useCandidates(line.id);
  const match = useMatch();
  const [selected, setSelected] = useState<LedgerLine[]>([]);
  const total = selected.reduce((sum, row) => sum.add(Money.of(row.amount, currency)), Money.of("0", currency)).toDecimalString();
  const balanced = selected.length > 0 && Money.of(total, currency).toDecimalString() === Money.of(line.amount, currency).toDecimalString();

  return (
    <Dialog header={t("banking.match.title")} visible onHide={onHide} style={{ width: "52rem", maxWidth: "95vw" }}>
      <LineSummary line={line} currency={currency} />
      <DataTable value={[...(candidates.data ?? [])]} loading={candidates.isFetching} size="small" className="erp-table" dataKey="id" selectionMode="multiple" selection={selected} onSelectionChange={(e) => setSelected(e.value)} emptyMessage={t("banking.match.none")} scrollable scrollHeight="20rem">
        <Column selectionMode="multiple" style={{ width: "3rem" }} />
        <Column header={t("banking.date")} body={(r: LedgerLine) => formatCalendarDate(r.date, i18n.language)} />
        <Column header={t("banking.entry")} body={(r: LedgerLine) => r.number} />
        <Column header={t("banking.description")} body={(r: LedgerLine) => [r.reference, r.description].filter(Boolean).join(" · ")} />
        <Column header={t("banking.amount")} align="right" body={(r: LedgerLine) => <span dir="ltr">{formatMoney(r.amount, currency)}</span>} />
      </DataTable>
      <p>{t("banking.match.selected")}: <strong dir="ltr">{formatMoney(total, currency)}</strong></p>
      {match.isError ? <ErrorMessage error={match.error} /> : null}
      <div className="erp-page__header-actions" style={{ justifyContent: "flex-end" }}>
        <Button label={t("actions.close")} text onClick={onHide} />
        <Button label={t("banking.match.submit")} icon="pi pi-check" disabled={!balanced} loading={match.isPending} onClick={() => match.mutate({ lineId: line.id, journalEntryLineIds: selected.map((r) => r.id) }, { onSuccess: onHide })} />
      </div>
    </Dialog>
  );
}

export function usePostableAccountOptions(): { label: string; value: string }[] {
  const { i18n } = useTranslation();
  const accounts = useChartOfAccounts();
  return (accounts.data ?? [])
    .filter((a) => a.isPostable && a.isActive && !a.controlSource && !a.partyId)
    .map((a) => ({ label: `${a.code} — ${localizedName(a, i18n.language)}`, value: a.id }));
}

export function EntryDialog({ line, currency, onHide }: { line: StatementLine; currency: string; onHide: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const options = usePostableAccountOptions();
  const create = useCreateBankEntry();
  const [counterAccountId, setCounterAccountId] = useState(line.suggestedRule?.counterAccountId ?? "");
  const [description, setDescription] = useState(line.description);
  // One key per opened dialog: a double click or a retry cannot post twice.
  const [key] = useState(newId);

  return (
    <Dialog header={t("banking.newEntry.title")} visible onHide={onHide} style={{ width: "36rem", maxWidth: "95vw" }}>
      <LineSummary line={line} currency={currency} />
      <div className="erp-field">
        <label htmlFor="counter">{t("banking.newEntry.account")}</label>
        <Dropdown inputId="counter" value={counterAccountId || null} onChange={(e) => setCounterAccountId(e.value as string)} options={options} filter virtualScrollerOptions={{ itemSize: 38 }} />
        <small className="erp-field__hint">{t("banking.newEntry.hint")}</small>
      </div>
      <div className="erp-field">
        <label htmlFor="entryNote">{t("banking.description")}</label>
        <InputText id="entryNote" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {create.isError ? <ErrorMessage error={create.error} /> : null}
      <div className="erp-page__header-actions" style={{ justifyContent: "flex-end" }}>
        <Button label={t("actions.close")} text onClick={onHide} />
        <Button label={t("banking.newEntry.submit")} icon="pi pi-check" disabled={!options.some((account) => account.value === counterAccountId)} loading={create.isPending} onClick={() => create.mutate({ lineId: line.id, counterAccountId, description, key }, { onSuccess: onHide })} />
      </div>
    </Dialog>
  );
}
