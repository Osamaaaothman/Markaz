import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { apiClient } from "../../shared/api/client";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";

type YearStyle = "FISCAL" | "YYYY" | "YY";

interface Entry {
  readonly documentType: string;
  readonly prefix: string;
  readonly branchCode: string | null;
  readonly yearStyle: YearStyle;
  readonly padding: number;
  readonly preview: string;
}

interface Response {
  readonly fiscalYear: string;
  readonly formats: readonly Entry[];
}

// Mirrors numberPrefix in packages/core so the preview follows the fields before they are saved.
export function previewNumber(prefix: string, branchCode: string, yearStyle: YearStyle, padding: number, fiscalYear: string, sequence: string): string {
  const digits = /\d{4}/.exec(fiscalYear)?.[0];
  const year = yearStyle === "FISCAL" || !digits ? fiscalYear : yearStyle === "YY" ? digits.slice(2) : digits;
  return `${[prefix.trim().toUpperCase(), branchCode.trim().toUpperCase(), year].filter(Boolean).join("-")}-${String(Number(sequence)).padStart(padding, "0")}`;
}

const PADDINGS = [3, 4, 5, 6, 7, 8, 9, 10];

export function NumberFormats({ canEdit }: { readonly canEdit: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ["numberFormats"], queryFn: async () => (await apiClient.get<Response>("/v1/company/number-formats")).data });

  if (!query.data) return query.isError ? <Button label={t("actions.retry")} onClick={() => void query.refetch()} /> : <PageSkeleton />;

  return (
    <section className="erp-card">
      <h2 className="erp-card__title">{t("numbering.title")}</h2>
      <p className="erp-card__empty" style={{ textAlign: "start" }}>
        {t("numbering.hint")}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table className="erp-table" style={{ minWidth: "56rem" }}>
          <thead>
            <tr>
              <th>{t("numbering.document")}</th>
              <th>{t("numbering.prefix")}</th>
              <th>{t("numbering.branchCode")}</th>
              <th>{t("numbering.year")}</th>
              <th>{t("numbering.digits")}</th>
              <th>{t("numbering.preview")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {query.data.formats.map((entry) => (
              <Row key={entry.documentType} entry={entry} fiscalYear={query.data.fiscalYear} canEdit={canEdit} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Row({ entry, fiscalYear, canEdit }: { readonly entry: Entry; readonly fiscalYear: string; readonly canEdit: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [prefix, setPrefix] = useState(entry.prefix);
  const [branchCode, setBranchCode] = useState(entry.branchCode ?? "");
  const [yearStyle, setYearStyle] = useState<YearStyle>(entry.yearStyle);
  const [padding, setPadding] = useState(entry.padding);
  const save = useMutation({
    mutationFn: () => apiClient.put(`/v1/company/number-formats/${entry.documentType}`, { prefix: prefix.trim(), branchCode: branchCode.trim() || null, yearStyle, padding }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["numberFormats"] }),
  });
  const name = t(`numbering.types.${entry.documentType}`);
  const code = /^[A-Za-z0-9]{1,10}$/;
  const valid = code.test(prefix.trim()) && (branchCode.trim() === "" || code.test(branchCode.trim()));
  const dirty = prefix !== entry.prefix || branchCode !== (entry.branchCode ?? "") || yearStyle !== entry.yearStyle || padding !== entry.padding;
  const errorCode = (save.error as { response?: { data?: { error?: { code?: string }; code?: string } } } | null)?.response?.data;
  const failure = (errorCode?.error?.code ?? errorCode?.code) === "PREFIX_IN_USE" ? "numbering.prefixInUse" : "numbering.saveFailed";

  return (
    <tr>
      <td>
        {name}
        {save.isError ? <div className="erp-field__error">{t(failure)}</div> : null}
      </td>
      <td>
        <InputText aria-label={`${name} ${t("numbering.prefix")}`} dir="ltr" maxLength={10} style={{ width: "100%" }} value={prefix} onChange={(e) => setPrefix(e.target.value)} disabled={!canEdit} />
      </td>
      <td>
        <InputText aria-label={`${name} ${t("numbering.branchCode")}`} dir="ltr" maxLength={10} style={{ width: "100%" }} value={branchCode} onChange={(e) => setBranchCode(e.target.value)} disabled={!canEdit} />
      </td>
      <td>
        <Dropdown
          aria-label={`${name} ${t("numbering.year")}`}
          style={{ width: "100%" }}
          value={yearStyle}
          options={(["FISCAL", "YYYY", "YY"] as const).map((value) => ({ value, label: t(`numbering.yearStyles.${value}`) }))}
          onChange={(e) => setYearStyle(e.value as YearStyle)}
          disabled={!canEdit}
        />
      </td>
      <td>
        <Dropdown aria-label={`${name} ${t("numbering.digits")}`} style={{ width: "100%" }} value={padding} options={PADDINGS} onChange={(e) => setPadding(e.value as number)} disabled={!canEdit} />
      </td>
      <td>
        <bdi dir="ltr" style={{ whiteSpace: "nowrap" }}>{previewNumber(prefix, branchCode, yearStyle, padding, fiscalYear, /\d+$/.exec(entry.preview)?.[0] ?? "1")}</bdi>
      </td>
      <td>{canEdit ? <Button type="button" text label={t("actions.save")} disabled={!dirty || !valid} loading={save.isPending} onClick={() => save.mutate()} /> : null}</td>
    </tr>
  );
}
