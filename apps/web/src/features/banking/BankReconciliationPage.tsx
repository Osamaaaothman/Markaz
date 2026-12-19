import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar } from "primereact/calendar";
import { Column } from "primereact/column";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Message } from "primereact/message";
import { SelectButton } from "primereact/selectbutton";
import { TabPanel, TabView } from "primereact/tabview";
import { apiErrorCode } from "../../shared/api/error-code";
import { usePermissions } from "../../shared/auth/use-permissions";
import { formatCalendarDate, toDateOnlyIsoString } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { DataGrid } from "../../shared/ui/DataGrid";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { usePaymentCashAccounts } from "../payments/use-payments";
import { ImportStatementDialog } from "./ImportStatementDialog";
import { EntryDialog, MatchDialog, usePostableAccountOptions } from "./LineDialogs";
import {
  useAutoMatch,
  useBankReport,
  useBankRules,
  useCreateBankRule,
  useDeleteBankRule,
  useSetCleared,
  useStatementLines,
  useUnmatch,
  type BankRule,
  type LedgerLine,
  type LineStatus,
  type StatementLine,
} from "./use-banking";

export function BankReconciliationPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const manage = can("bank_reconciliation:manage");
  const accounts = usePaymentCashAccounts("BANK_TRANSFER");
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState<LineStatus>("UNMATCHED");
  const [asOf, setAsOf] = useState(new Date());
  const [dialog, setDialog] = useState<{ kind: "import" } | { kind: "match" | "entry"; line: StatementLine } | null>(null);
  const lines = useStatementLines(accountId, status);
  const report = useBankReport(accountId, toDateOnlyIsoString(asOf));
  const autoMatch = useAutoMatch();
  const unmatch = useUnmatch();
  const setCleared = useSetCleared();
  const currency = report.data?.currency ?? "SAR";
  const rows = lines.data?.pages.flatMap((p) => p.data) ?? [];

  const money = (amount: string): React.JSX.Element => <span dir="ltr">{formatMoney(amount, currency)}</span>;
  const figure = (key: string, value: string | null): React.JSX.Element => (
    <tr>
      <th style={{ textAlign: "start", paddingBlock: "0.35rem", paddingInlineEnd: "2rem", fontWeight: 500 }}>{t(`banking.report.${key}`)}</th>
      <td style={{ textAlign: "end" }}>{value === null ? "—" : money(value)}</td>
    </tr>
  );

  return (
    <div className="erp-page erp-page--wide">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("banking.title")}</h1>
          <p className="erp-page__subtitle">{t("banking.subtitle")}</p>
        </div>
        <div className="erp-page__header-actions">
          <Dropdown aria-label={t("banking.account")} placeholder={t("banking.chooseAccount")} value={accountId || null} onChange={(e) => { setAccountId(e.value as string); autoMatch.reset(); }} filter loading={accounts.isFetching} options={(accounts.data ?? []).map((a) => ({ label: `${a.code} — ${localizedName(a, i18n.language)}`, value: a.id }))} />
          <PermissionButton allowed={manage} label={t("banking.import.title")} icon="pi pi-upload" disabled={!accountId} onClick={() => setDialog({ kind: "import" })} />
        </div>
      </div>

      {!accountId ? (
        <p className="erp-field__hint">{accounts.data?.length === 0 ? t("banking.noAccounts") : t("banking.chooseAccount")}</p>
      ) : (
        <TabView>
          <TabPanel header={t("banking.tabs.lines")}>
            <div className="erp-page__header-actions" style={{ marginBottom: "0.75rem", justifyContent: "space-between" }}>
              <SelectButton value={status} allowEmpty={false} onChange={(e) => setStatus(e.value as LineStatus)} options={(["UNMATCHED", "MATCHED", "ALL"] as const).map((value) => ({ value, label: t(`banking.status.${value}`) }))} />
              <PermissionButton allowed={manage} label={t("banking.autoMatch")} icon="pi pi-bolt" outlined loading={autoMatch.isPending} onClick={() => autoMatch.mutate(accountId)} />
            </div>
            {autoMatch.isSuccess ? <Message severity="info" text={t("banking.autoMatched", { count: autoMatch.data.matched })} /> : null}
            {autoMatch.isError ? <Message severity="error" text={t([`banking.errors.${apiErrorCode(autoMatch.error) ?? "GENERIC"}`, "banking.errors.GENERIC"])} /> : null}
            {lines.isError ? <p className="erp-page__error">{t("status.error")}</p> : null}
            <DataGrid value={rows} className="erp-table" stripedRows showGridlines size="small" emptyMessage={t("status.empty")} more={{ hasMore: lines.hasNextPage, loading: lines.isFetchingNextPage, error: lines.isFetchNextPageError, onLoadMore: () => void lines.fetchNextPage() }}>
              <Column header={t("banking.date")} style={{ width: "8rem" }} body={(r: StatementLine) => formatCalendarDate(r.date, i18n.language)} />
              <Column header={t("banking.description")} body={(r: StatementLine) => [r.description, r.reference].filter(Boolean).join(" · ")} />
              <Column header={t("banking.amount")} align="right" style={{ width: "11rem" }} body={(r: StatementLine) => money(r.amount)} />
              <Column header={t("banking.matchedTo")} style={{ width: "14rem" }} body={(r: StatementLine) => (r.matches.length ? r.matches.map((m) => m.number).join(", ") : r.suggestedRule ? t("banking.ruleSuggests", { text: r.suggestedRule.contains }) : "")} />
              <Column header="" style={{ width: "15rem" }} body={(r: StatementLine) => r.matches.length ? (
                <PermissionButton allowed={manage} label={t("banking.unmatch")} text size="small" onClick={() => unmatch.mutate(r.id)} />
              ) : (
                <>
                  <PermissionButton allowed={manage} label={t("banking.match.submit")} text size="small" onClick={() => setDialog({ kind: "match", line: r })} />
                  <PermissionButton allowed={manage} label={t("banking.newEntry.short")} text size="small" onClick={() => setDialog({ kind: "entry", line: r })} />
                </>
              )} />
            </DataGrid>
          </TabPanel>

          <TabPanel header={t("banking.tabs.report")}>
            <div className="erp-field" style={{ maxWidth: "14rem" }}>
              <label htmlFor="asOf">{t("banking.report.asOf")}</label>
              <Calendar inputId="asOf" value={asOf} onChange={(e) => { if (e.value) setAsOf(e.value); }} dateFormat="yy-mm-dd" showIcon />
            </div>
            {report.isError ? <p className="erp-page__error">{t("status.error")}</p> : null}
            {report.data ? (
              <>
                <table>
                  <tbody>
                    {figure("statementBalance", report.data.statementBalance)}
                    {figure("outstandingDeposits", report.data.outstandingDeposits)}
                    {figure("outstandingPayments", report.data.outstandingPayments)}
                    {figure("bookBalance", report.data.bookBalance)}
                    {figure("difference", report.data.difference)}
                  </tbody>
                </table>
                {report.data.statementBalance === null ? <Message severity="warn" text={t("banking.report.noStatementBalance")} /> : null}
                {report.data.unmatchedStatementCount > 0 ? <Message severity="warn" text={t("banking.report.unmatched", { count: report.data.unmatchedStatementCount, amount: formatMoney(report.data.unmatchedStatementTotal, currency) })} /> : null}
                <h3>{t("banking.report.outstandingTitle")}</h3>
                <DataGrid value={[...report.data.outstanding]} className="erp-table" size="small" stripedRows showGridlines emptyMessage={t("status.empty")}>
                  <Column header={t("banking.date")} body={(r: LedgerLine) => formatCalendarDate(r.date, i18n.language)} />
                  <Column header={t("banking.entry")} body={(r: LedgerLine) => r.number} />
                  <Column header={t("banking.description")} body={(r: LedgerLine) => [r.reference, r.description].filter(Boolean).join(" · ")} />
                  <Column header={t("banking.amount")} align="right" body={(r: LedgerLine) => money(r.amount)} />
                  <Column header="" body={(r: LedgerLine) => <PermissionButton allowed={manage} label={t("banking.report.markCleared")} tooltip={t("banking.report.markClearedHint")} tooltipOptions={{ position: "top" }} text size="small" onClick={() => setCleared.mutate({ accountId, journalEntryLineIds: [r.id], cleared: true })} />} />
                </DataGrid>
                {report.data.outstandingTruncated ? <p className="erp-field__hint">{t("banking.report.truncated")}</p> : null}
              </>
            ) : null}
          </TabPanel>

          <TabPanel header={t("banking.tabs.rules")}>
            <RulesTab manage={manage} />
          </TabPanel>
        </TabView>
      )}

      {dialog?.kind === "import" ? <ImportStatementDialog accountId={accountId} onHide={() => setDialog(null)} /> : null}
      {dialog?.kind === "match" ? <MatchDialog line={dialog.line} currency={currency} onHide={() => setDialog(null)} /> : null}
      {dialog?.kind === "entry" ? <EntryDialog line={dialog.line} currency={currency} onHide={() => setDialog(null)} /> : null}
    </div>
  );
}

function RulesTab({ manage }: { manage: boolean }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const rules = useBankRules();
  const create = useCreateBankRule();
  const remove = useDeleteBankRule();
  const options = usePostableAccountOptions();
  const [contains, setContains] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("OUT");
  const [counterAccountId, setCounterAccountId] = useState("");

  return (
    <>
      <p className="erp-field__hint">{t("banking.rules.hint")}</p>
      <div className="erp-page__header-actions" style={{ marginBottom: "0.75rem", flexWrap: "wrap" }}>
        <InputText aria-label={t("banking.rules.contains")} placeholder={t("banking.rules.contains")} value={contains} maxLength={100} onChange={(e) => setContains(e.target.value)} />
        <SelectButton value={direction} allowEmpty={false} onChange={(e) => setDirection(e.value as "IN" | "OUT")} options={(["OUT", "IN"] as const).map((value) => ({ value, label: t(`banking.rules.${value}`) }))} />
        <Dropdown aria-label={t("banking.newEntry.account")} placeholder={t("banking.newEntry.account")} value={counterAccountId || null} onChange={(e) => setCounterAccountId(e.value as string)} options={options} filter virtualScrollerOptions={{ itemSize: 38 }} style={{ minWidth: "18rem" }} />
        <PermissionButton allowed={manage} label={t("banking.rules.add")} icon="pi pi-plus" disabled={!contains.trim() || !counterAccountId} loading={create.isPending} onClick={() => create.mutate({ contains, direction, counterAccountId }, { onSuccess: () => setContains("") })} />
      </div>
      <DataGrid value={[...(rules.data ?? [])]} className="erp-table" size="small" stripedRows showGridlines emptyMessage={t("status.empty")}>
        <Column header={t("banking.rules.contains")} body={(r: BankRule) => r.contains} />
        <Column header={t("banking.rules.direction")} body={(r: BankRule) => t(`banking.rules.${r.direction}`)} />
        <Column header={t("banking.newEntry.account")} body={(r: BankRule) => `${r.counterAccount.code} — ${localizedName(r.counterAccount, i18n.language)}`} />
        <Column header="" style={{ width: "5rem" }} body={(r: BankRule) => <PermissionButton allowed={manage} icon="pi pi-trash" text severity="danger" aria-label={t("banking.rules.delete")} onClick={() => remove.mutate(r.id)} />} />
      </DataGrid>
    </>
  );
}
