import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Column } from "primereact/column";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { DataGrid } from "../../shared/ui/DataGrid";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { PartyPicker } from "../accounting/PartyPicker";

type Mode = "OFF" | "WARN" | "BLOCK";
interface PartyTerms {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly creditLimit: string | null;
  readonly paymentTermDays: number | null;
  readonly outstanding: string;
}
interface Overview {
  readonly mode: Mode;
  readonly overdueDays: number | null;
  readonly parties: readonly PartyTerms[];
}

const DECIMAL = /^\d{1,15}(\.\d{1,4})?$/;
const DAYS = /^\d{1,3}$/;
const optionalDays = (value: string): number | null => (value === "" ? null : Number(value));
const validDays = (value: string): boolean => value === "" || (DAYS.test(value) && Number(value) <= 730);

export function CreditControlPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const manage = can("credit_control:manage");
  const currency = useCurrentUser().data?.companyDefaultCurrency ?? "SAR";
  const qc = useQueryClient();
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["credit", "overview"],
    queryFn: async () => (await apiClient.get<Overview>("/v1/credit-control")).data,
  });
  const [mode, setMode] = useState<Mode>("OFF");
  const [overdueDays, setOverdueDays] = useState("");
  const [editing, setEditing] = useState<{ partyId: string; limit: string; days: string } | null>(null);

  useEffect(() => {
    if (!data) return;
    setMode(data.mode);
    setOverdueDays(data.overdueDays === null ? "" : String(data.overdueDays));
  }, [data]);

  const refresh = (): void => void qc.invalidateQueries({ queryKey: ["credit"] });
  const savePolicy = useMutation({
    mutationFn: async () => (await apiClient.put<{ ok: boolean }>("/v1/credit-control/policy", { mode, overdueDays: optionalDays(overdueDays) })).data,
    onSuccess: refresh,
  });
  const saveParty = useMutation({
    mutationFn: async (value: { partyId: string; limit: string; days: string }) =>
      (await apiClient.put<{ ok: boolean }>(`/v1/credit-control/parties/${value.partyId}`, { creditLimit: value.limit === "" ? null : value.limit, paymentTermDays: optionalDays(value.days) })).data,
    onSuccess: () => {
      refresh();
      setEditing(null);
    },
  });

  if (isPending) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <div className="erp-page">
        <p className="erp-page__error">{t("status.error")}</p>
        <button type="button" className="erp-button-link" onClick={() => void refetch()}>{t("actions.retry")}</button>
      </div>
    );
  }

  const validEdit = editing !== null && editing.partyId !== "" && (editing.limit === "" || DECIMAL.test(editing.limit)) && validDays(editing.days);

  return (
    <div className="erp-page erp-page--wide">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("credit.title")}</h1>
          <p className="erp-page__subtitle">{t("credit.subtitle")}</p>
        </div>
        <div className="erp-page__header-actions">
          <PermissionButton allowed={manage} label={t("credit.addParty")} icon="pi pi-plus" onClick={() => setEditing({ partyId: "", limit: "", days: "" })} />
        </div>
      </div>

      <div className="erp-form-grid">
        <div className="erp-field">
          <label htmlFor="creditMode">{t("credit.mode")}</label>
          <Dropdown inputId="creditMode" value={mode} disabled={!manage} onChange={(e) => setMode(e.value as Mode)} options={(["OFF", "WARN", "BLOCK"] as const).map((value) => ({ value, label: t(`credit.modes.${value}`) }))} />
        </div>
        <div className="erp-field">
          <label htmlFor="overdueDays">{t("credit.overdueDays")}</label>
          <InputText id="overdueDays" inputMode="numeric" dir="ltr" value={overdueDays} disabled={!manage} onChange={(e) => setOverdueDays(e.target.value.trim())} />
          <small className="erp-field__hint">{t("credit.overdueDaysHint")}</small>
        </div>
        <div className="erp-field" style={{ alignSelf: "end" }}>
          <PermissionButton allowed={manage} label={t("actions.save")} icon="pi pi-check" disabled={!validDays(overdueDays)} loading={savePolicy.isPending} onClick={() => savePolicy.mutate()} />
        </div>
      </div>

      <DataGrid value={[...data.parties]} className="erp-table" size="small" stripedRows showGridlines emptyMessage={t("status.empty")}>
        <Column header={t("credit.party")} body={(p: PartyTerms) => localizedName(p, i18n.language)} />
        <Column header={t("credit.limit")} align="right" body={(p: PartyTerms) => (p.creditLimit === null ? "—" : <span dir="ltr">{formatMoney(p.creditLimit, currency)}</span>)} />
        <Column header={t("credit.outstanding")} align="right" body={(p: PartyTerms) => <span dir="ltr">{formatMoney(p.outstanding, currency)}</span>} />
        <Column header={t("credit.termDays")} align="center" body={(p: PartyTerms) => p.paymentTermDays ?? "—"} />
        <Column header="" style={{ width: "5rem" }} body={(p: PartyTerms) => (
          <PermissionButton allowed={manage} icon="pi pi-pencil" text aria-label={t("credit.edit")} onClick={() => setEditing({ partyId: p.id, limit: p.creditLimit ?? "", days: p.paymentTermDays === null ? "" : String(p.paymentTermDays) })} />
        )} />
      </DataGrid>

      {editing ? (
        <Dialog header={t("credit.edit")} visible onHide={() => setEditing(null)} style={{ width: "32rem", maxWidth: "95vw" }}>
          <div className="erp-field">
            <label htmlFor="creditParty">{t("credit.party")}</label>
            <PartyPicker inputId="creditParty" value={editing.partyId || null} current={data.parties.find((p) => p.id === editing.partyId) ? { ...data.parties.find((p) => p.id === editing.partyId)!, kind: "CUSTOMER" } : null} onChange={(party) => setEditing({ ...editing, partyId: party?.id ?? "" })} />
          </div>
          <div className="erp-field">
            <label htmlFor="creditLimit">{t("credit.limit")}</label>
            <InputText id="creditLimit" inputMode="decimal" dir="ltr" value={editing.limit} onChange={(e) => setEditing({ ...editing, limit: e.target.value.trim() })} />
            <small className="erp-field__hint">{t("credit.emptyMeansNone")}</small>
          </div>
          <div className="erp-field">
            <label htmlFor="termDays">{t("credit.termDays")}</label>
            <InputText id="termDays" inputMode="numeric" dir="ltr" value={editing.days} onChange={(e) => setEditing({ ...editing, days: e.target.value.trim() })} />
          </div>
          <div className="erp-page__header-actions" style={{ justifyContent: "flex-end" }}>
            <Button label={t("actions.cancel")} text onClick={() => setEditing(null)} />
            <Button label={t("actions.save")} icon="pi pi-check" disabled={!validEdit} loading={saveParty.isPending} onClick={() => saveParty.mutate(editing)} />
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
