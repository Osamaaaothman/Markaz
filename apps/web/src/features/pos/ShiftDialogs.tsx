import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../shared/api/client";
import { downloadBlob } from "../../shared/lib/download-file";
import { formatMoney } from "../../shared/lib/money";
import { ExportButtons } from "../../shared/ui/ExportButtons";
import { posApi, type Approval, type FoundSale, type PosContext, type SaleResult, type SessionReport, type TenderMethod } from "./pos-api";
import { ApprovalDialog } from "./PosDialogs";
import { openDrawer } from "./receipt-print";
import { usePosError } from "./use-pos-error";

interface BaseProps {
  sessionId: string;
  currency: string;
  onClose: () => void;
}

export function CashDialog({ sessionId, approvers, onClose }: Omit<BaseProps, "currency"> & { approvers: PosContext["approvers"] }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [kind, setKind] = useState<"CASH_IN" | "CASH_OUT" | "DRAWER_OPEN">("CASH_OUT");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const { error, busy, guard } = usePosError();

  const save = async (approval?: Approval): Promise<void> => {
    const code = await guard(async () => {
      await posApi.movement(sessionId, { kind, reason, ...(kind === "DRAWER_OPEN" ? {} : { amount }), ...(approval ? { approval } : {}) });
      await openDrawer();
      onClose();
    });
    if (code === "APPROVAL_REQUIRED") setAsking(true);
  };

  return (
    <Dialog header={t("cash.title")} visible onHide={onClose} className="pos-dialog">
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {(["CASH_IN", "CASH_OUT", "DRAWER_OPEN"] as const).map((k) => (
            <option key={k} value={k}>{t(`cash.${k}`)}</option>
          ))}
        </select>
        {kind !== "DRAWER_OPEN" && (
          <label>
            {t("cash.amount")}
            <InputText inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
        )}
        <label>
          {t("cash.reason")}
          <InputText value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </label>
        {error && <p className="pos-error">{error}</p>}
        <Button type="submit" label={t("common.save")} loading={busy} disabled={!reason.trim() || (kind !== "DRAWER_OPEN" && !(Number(amount) > 0))} />
      </form>
      {asking && (
        <ApprovalDialog
          approvers={approvers}
          onClose={() => setAsking(false)}
          onApprove={(approval) => {
            setAsking(false);
            void save(approval);
          }}
        />
      )}
    </Dialog>
  );
}

export function ReportView({ report, currency, management }: { report: SessionReport; currency: string; management?: boolean }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const { guard, error } = usePosError();
  const row = (label: string, value: string, money = true): React.JSX.Element => (
    <p className="pos-row" key={label}>
      <span>{label}</span>
      <strong dir="ltr">{money ? formatMoney(value, currency) : value}</strong>
    </p>
  );
  const download = (format: "csv" | "pdf") =>
    guard(async () => {
      const params = { format, language: i18n.language.startsWith("ar") ? "ar" : "en" };
      const path = management ? `reports/${report.sessionId}` : `sessions/${report.sessionId}/report`;
      const response = await apiClient.get<Blob>(`/v1/pos/${path}/export`, { params, responseType: "blob" });
      downloadBlob(response.data, `${report.number}.${format}`);
    });
  return (
    <div className="pos-report">
      {row(t("report.session"), report.number, false)}
      {row(t("report.cashier"), report.cashier, false)}
      {row(t("report.openingFloat"), report.openingFloat)}
      {row(t("report.salesCount"), String(report.salesCount), false)}
      {row(t("report.sales"), report.total.sales)}
      {row(t("report.returns"), report.total.returns)}
      {row(t("report.tax"), report.tax.sales)}
      {row(t("report.discounts"), report.discounts)}
      {report.byMethod.map((m) => row(t(`method.${m.method}`), m.sales))}
      {row(t("report.cashIn"), report.cashIn)}
      {row(t("report.cashOut"), report.cashOut)}
      {row(t("report.expectedCash"), report.cash.expected)}
      {report.cash.counted !== null && row(t("report.countedCash"), report.cash.counted)}
      {report.cash.variance !== null && row(t("report.variance"), report.cash.variance)}
      {report.card.counted !== null && row(t("report.expectedCard"), report.card.expected)}
      {report.card.counted !== null && row(t("close.countedCard"), report.card.counted)}
      {report.card.variance !== null && row(t("report.cardVariance"), report.card.variance)}
      {error && <p role="alert" className="pos-error">{error}</p>}
      <div className="pos-actions">
        <ExportButtons options={[
          { format: "csv", label: t("report.csv"), run: () => download("csv") },
          { format: "pdf", label: t("report.pdf"), run: () => download("pdf") },
        ]} />
      </div>
    </div>
  );
}

export function ShiftReportDialog({ sessionId, currency, blind, onClose }: BaseProps & { blind: boolean }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [report, setReport] = useState<SessionReport | null>(null);
  const { error, guard } = usePosError();
  useEffect(() => {
    if (blind) return;
    void guard(async () => setReport(await posApi.report(sessionId)));
  }, [sessionId, guard, blind]);
  return (
    <Dialog header={t("report.xTitle")} visible onHide={onClose} className="pos-dialog">
      {blind ? <p>{t("report.blind")}</p> : report && <ReportView report={report} currency={currency} />}
      {error && <p className="pos-error">{error}</p>}
    </Dialog>
  );
}

export function CloseDialog({ sessionId, currency, hasCard, onClose, onClosed }: BaseProps & { hasCard: boolean; onClosed: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [cash, setCash] = useState("");
  const [card, setCard] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SessionReport | null>(null);
  const { error, busy, guard } = usePosError();
  const done = result ? onClosed : onClose;
  return (
    <Dialog header={result ? t("report.zTitle") : t("close.title")} visible onHide={() => !busy && done()} className="pos-dialog">
      {result ? (
        <ReportView report={result} currency={currency} />
      ) : (
        <form
          className="pos-form"
          onSubmit={(e) => {
            e.preventDefault();
            void guard(async () =>
              setResult(
                await posApi.close(sessionId, {
                  countedCash: cash,
                  ...(hasCard && card ? { countedCard: card } : {}),
                  ...(note.trim() ? { note } : {}),
                  language: i18n.language.startsWith("ar") ? "ar" : "en",
                }),
              ),
            );
          }}
        >
          <label>
            {t("close.countedCash")}
            <InputText inputMode="decimal" autoFocus value={cash} onChange={(e) => setCash(e.target.value)} />
          </label>
          {hasCard && (
            <label>
              {t("close.countedCard")}
              <InputText inputMode="decimal" value={card} onChange={(e) => setCard(e.target.value)} />
            </label>
          )}
          <label>
            {t("close.note")}
            <InputText value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          {error && <p className="pos-error">{error}</p>}
          <Button type="submit" label={t("close.confirm")} severity="danger" loading={busy} disabled={cash === ""} />
        </form>
      )}
    </Dialog>
  );
}

export function ReturnDialog({ sessionId, currency, hasCard, onClose, onReturned }: BaseProps & { hasCard: boolean; onReturned: (result: SaleResult, cash: boolean) => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [query, setQuery] = useState("");
  const [sale, setSale] = useState<FoundSale | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [method, setMethod] = useState<TenderMethod>("CASH");
  // One key per attempt at this return: a retry after a timeout must not refund twice.
  const pendingReturn = "pos-return:" + sessionId;
  const [key] = useState(() => sessionStorage.getItem(pendingReturn) ?? crypto.randomUUID());
  const { error, busy, guard } = usePosError();
  const lines = Object.entries(quantities)
    .filter(([, q]) => Number(q) > 0)
    .map(([originalLineId, quantity]) => ({ originalLineId, quantity }));

  return (
    <Dialog header={t("returns.title")} visible onHide={() => !busy && onClose()} className="pos-dialog">
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setSale(null);
          void guard(async () => {
            const found = await posApi.findSale(query.trim());
            setSale(found);
            setQuantities({});
            setMethod(!hasCard ? "CASH" : found.methods[0] ?? "CASH");
          });
        }}
      >
        <InputText autoFocus placeholder={t("returns.search")} value={query} disabled={busy} onChange={(e) => { setSale(null); setQuery(e.target.value); }} />
        <Button type="submit" outlined label={t("returns.find")} disabled={busy || !query.trim()} />
      </form>
      {sale && (
        <div className="pos-form">
          <ul className="pos-list">
            {sale.lines.map((line) => (
              <li key={line.id} className="pos-row">
                <span>{line.description}</span>
                <span>{t("returns.returnable", { quantity: Number(line.returnableQuantity) })}</span>
                <InputText
                  inputMode="decimal"
                  className="pos-qty"
                  aria-label={line.description}
                  disabled={busy || Number(line.returnableQuantity) <= 0}
                  value={quantities[line.id] ?? ""}
                  onChange={(e) => setQuantities((q) => ({ ...q, [line.id]: e.target.value }))}
                />
              </li>
            ))}
          </ul>
          {hasCard && sale.methods.includes("CARD") && (
            <select disabled={busy} value={method} onChange={(e) => setMethod(e.target.value as TenderMethod)}>
              <option value="CASH">{t("method.CASH")}</option>
              <option value="CARD">{t("method.CARD")}</option>
            </select>
          )}
          <Button
            label={t("returns.confirm")}
            severity="danger"
            loading={busy}
            disabled={busy || lines.length === 0 || sale.lines.some((l) => {
              const q = quantities[l.id];
              return q && (!/^\d+(?:\.\d{1,4})?$/.test(q) || Number(q) > Number(l.returnableQuantity));
            })}
            onClick={() => void guard(async () => {
              sessionStorage.setItem(pendingReturn, key);
              const result = await posApi.refund({ sessionId, originalInvoiceId: sale.invoiceId, lines, refundMethod: method }, key);
              sessionStorage.removeItem(pendingReturn);
              onReturned(result, method === "CASH");
            })}
          />
        </div>
      )}
      {error && <p className="pos-error">{error}</p>}
      <p className="pos-hint">{t("returns.exchangeHint", { currency })}</p>
    </Dialog>
  );
}
