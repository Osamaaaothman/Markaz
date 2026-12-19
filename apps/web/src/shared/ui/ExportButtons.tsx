import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import type { ExportFormat } from "../../features/accounting/export-report";
import "./export-options.css";

const formats = {
  xlsx: { icon: "pi pi-file-excel", label: "stockLists.excel" },
  csv: { icon: "pi pi-file", label: "actions.exportCsv" },
  pdf: { icon: "pi pi-file-pdf", label: "actions.exportPdf" },
  print: { icon: "pi pi-print", label: "actions.print" },
} as const;

interface ExportOption {
  readonly format: keyof typeof formats;
  readonly label?: string;
  readonly run: () => void | Promise<unknown>;
}

// Standard report endpoints support these three formats. Other tables supply
// only the actions their own endpoint or selection already supports.
export type ExportButtonsProps = {
  readonly disabled?: boolean;
  readonly children?: ReactNode;
  /** A single stock movement already has its own dialog. */
  readonly inDialog?: boolean;
} & (
  | { readonly onExport: (format: ExportFormat) => Promise<void> }
  | { readonly options: readonly ExportOption[] }
);

export function ExportButtons(props: ExportButtonsProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<ExportOption["format"] | null>(null);
  const [failed, setFailed] = useState(false);
  const options: readonly ExportOption[] = "options" in props
    ? props.options
    : (["csv", "pdf", "print"] as const).map((format) => ({ format, run: () => props.onExport(format) }));
  const disabled = props.disabled || loading !== null;

  const handleClick = async (option: ExportOption) => {
    if (disabled) return;
    setFailed(false);
    setLoading(option.format);
    try {
      await option.run();
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(null);
    }
  };

  const choices = (
    <div className="mk-export-options" aria-busy={loading !== null}>
      {props.children}
      {options.map((option) => (
        <Button
          key={option.format}
          type="button"
          text
          label={option.label ?? t(formats[option.format].label)}
          icon={formats[option.format].icon}
          loading={loading === option.format}
          disabled={disabled}
          onClick={() => void handleClick(option)}
        />
      ))}
      {failed ? <p role="alert" className="erp-page__error">{t("exportProgress.failed")}</p> : null}
    </div>
  );
  if (props.inDialog) return choices;
  return (
    <>
      <Button
        type="button"
        label={t("actions.export")}
        icon="pi pi-download"
        aria-haspopup="dialog"
        aria-expanded={open}
        outlined
        loading={!open && loading !== null}
        disabled={disabled}
        onClick={() => { setFailed(false); setOpen(true); }}
      />
      <Dialog
        className="erp-dialog mk-export-dialog"
        header={t("actions.exportOptions")}
        visible={open}
        onHide={() => setOpen(false)}
        modal
        draggable={false}
      >
        {choices}
      </Dialog>
    </>
  );
}
