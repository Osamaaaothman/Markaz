import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Message } from "primereact/message";
import { apiErrorCode } from "../../shared/api/error-code";
import type { StatementTable } from "./statement-file.worker";
import { useImportMapping, useImportStatement, type CsvMapping } from "./use-banking";

const NONE = "__none__";
const COLUMNS = ["date", "description", "amount", "moneyIn", "moneyOut", "reference", "balance"] as const;
type Column = (typeof COLUMNS)[number];

function readTable(file: File): Promise<StatementTable> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./statement-file.worker.ts", import.meta.url), { type: "module" });
    const finish = (run: () => void): void => {
      window.clearTimeout(timer);
      worker.terminate();
      run();
    };
    const timer = window.setTimeout(() => finish(() => reject(new Error("FILE_LIMIT"))), 15000);
    worker.onmessage = (event: MessageEvent<{ table?: StatementTable; error?: string }>) =>
      finish(() => (event.data.table ? resolve(event.data.table) : reject(new Error(event.data.error))));
    worker.onerror = () => finish(() => reject(new Error("INVALID_FILE")));
    worker.postMessage(file);
  });
}

function detectFormat(name: string, content: string): "OFX" | "MT940" | "CAMT053" | "CSV" {
  if (/\.(csv|xlsx)$/i.test(name)) return "CSV";
  if (/<OFX>|OFXHEADER/i.test(content)) return "OFX";
  if (/<BkToCstmrStmt>|camt\.053/i.test(content)) return "CAMT053";
  return "MT940";
}

export function ImportStatementDialog({ accountId, onHide }: { accountId: string; onHide: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const saved = useImportMapping(accountId);
  const importStatement = useImportStatement();
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<StatementTable | null>(null);
  const [text, setText] = useState<{ format: "OFX" | "MT940" | "CAMT053"; content: string } | null>(null);
  const [mapping, setMapping] = useState<CsvMapping>({ date: "", dateOrder: "DMY", description: "" });
  const [closingBalance, setClosingBalance] = useState("");
  const [fileError, setFileError] = useState("");

  const choose = async (file: File): Promise<void> => {
    setFileName(file.name);
    setTable(null);
    setText(null);
    setFileError("");
    importStatement.reset();
    try {
      const format = detectFormat(file.name, /\.(csv|xlsx)$/i.test(file.name) ? "" : await file.slice(0, 4000).text());
      if (format !== "CSV") {
        if (file.size > 900_000) throw new Error("FILE_LIMIT");
        setText({ format, content: await file.text() });
        return;
      }
      const parsed = await readTable(file);
      setTable(parsed);
      // Reuse this bank's saved columns when the new file still has them.
      const previous = saved.data;
      if (previous && parsed.headers.includes(previous.date) && parsed.headers.includes(previous.description)) setMapping(previous);
      else setMapping({ date: "", dateOrder: "DMY", description: "" });
    } catch (error) {
      setFileError(error instanceof Error && error.message === "FILE_LIMIT" ? "FILE_LIMIT" : "INVALID_FILE");
    }
  };

  const ready = text !== null || (table !== null && mapping.date !== "" && mapping.description !== "" && Boolean(mapping.amount || (mapping.moneyIn && mapping.moneyOut)));
  const submit = (): void => {
    const common = { accountId, fileName, ...(closingBalance.trim() ? { closingBalance: closingBalance.trim() } : {}) };
    importStatement.mutate(text ? { ...common, ...text } : { ...common, format: "CSV", rows: table!.rows, mapping });
  };
  const setColumn = (column: Column, value: string): void => {
    setMapping((previous) => {
      const next = { ...previous };
      if (value === NONE) delete next[column];
      else next[column] = value;
      if (column === "date" || column === "description") next[column] = value === NONE ? "" : value;
      return next;
    });
  };

  const code = fileError || (importStatement.isError ? (apiErrorCode(importStatement.error) ?? "GENERIC") : "");
  return (
    <Dialog header={t("banking.import.title")} visible onHide={onHide} style={{ width: "44rem", maxWidth: "95vw" }}>
      <p className="erp-field__hint">{t("banking.import.hint")}</p>
      <input type="file" accept=".csv,.xlsx,.ofx,.qfx,.sta,.mt940,.txt,.xml" aria-label={t("banking.import.file")} onChange={(e) => { const file = e.target.files?.[0]; if (file) void choose(file); }} />
      {table ? (
        <div className="erp-form-grid" style={{ marginTop: "1rem" }}>
          {COLUMNS.map((column) => (
            <div className="erp-field" key={column}>
              <label htmlFor={`map-${column}`}>{t(`banking.import.columns.${column}`)}</label>
              <Dropdown inputId={`map-${column}`} value={mapping[column] || NONE} onChange={(e) => setColumn(column, e.value as string)} options={[{ label: t("banking.import.notUsed"), value: NONE }, ...table.headers.map((h) => ({ label: h, value: h }))]} />
            </div>
          ))}
          <div className="erp-field">
            <label htmlFor="map-order">{t("banking.import.dateOrder")}</label>
            <Dropdown inputId="map-order" value={mapping.dateOrder} onChange={(e) => setMapping((p) => ({ ...p, dateOrder: e.value as CsvMapping["dateOrder"] }))} options={[{ label: t("banking.import.orders.DMY"), value: "DMY" }, { label: t("banking.import.orders.MDY"), value: "MDY" }, { label: t("banking.import.orders.YMD"), value: "YMD" }]} />
          </div>
        </div>
      ) : null}
      {table || text ? (
        <div className="erp-field" style={{ marginTop: "1rem" }}>
          <label htmlFor="closing">{t("banking.import.closingBalance")}</label>
          <InputText id="closing" dir="ltr" inputMode="decimal" value={closingBalance} onChange={(e) => setClosingBalance(e.target.value)} />
          <small className="erp-field__hint">{t("banking.import.closingHint")}</small>
        </div>
      ) : null}
      {code ? <Message severity="error" text={t([`banking.errors.${code}`, "banking.errors.GENERIC"])} /> : null}
      {importStatement.isSuccess ? <Message severity="success" text={t("banking.import.done", importStatement.data)} /> : null}
      <div className="erp-page__header-actions" style={{ marginTop: "1rem", justifyContent: "flex-end" }}>
        <Button label={t("actions.close")} text onClick={onHide} />
        <Button label={t("banking.import.submit")} icon="pi pi-upload" disabled={!ready || importStatement.isSuccess} loading={importStatement.isPending} onClick={submit} />
      </div>
    </Dialog>
  );
}
