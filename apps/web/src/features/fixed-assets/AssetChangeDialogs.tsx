import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { toDateOnlyIsoString } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { useAccounts } from "../accounting/use-accounts";
import { PartyPicker } from "../accounting/PartyPicker";
import { useComplianceOverview } from "../compliance/use-compliance";
import { complianceIssueErrorKey } from "../compliance/issue-error-key";
import { useTaxCodes } from "../purchasing/use-invoicing";
import { fixedAssetErrorCode, fixedAssetErrorKey, useAssetChange, type AssetChange, type FixedAssetDetail } from "./use-fixed-assets";

export type AssetChangeKind = AssetChange["kind"];

interface Props {
  readonly asset: FixedAssetDetail;
  readonly kind: AssetChangeKind;
  readonly onHide: () => void;
}

const DECIMAL = /^\d+(\.\d{1,4})?$/;

const TITLES: Readonly<Record<AssetChangeKind, string>> = {
  sell: "fixedAssets.actions.sell",
  additions: "fixedAssets.actions.addCost",
  estimate: "fixedAssets.actions.estimate",
  impairment: "fixedAssets.actions.impair",
  pause: "fixedAssets.actions.pause",
  resume: "fixedAssets.actions.resume",
  split: "fixedAssets.actions.split",
  usage: "fixedAssets.actions.usage",
};

// One dialog for every post-capitalization change: each kind only shows the fields its endpoint reads.
export function AssetChangeDialog({ asset, kind, onHide }: Props): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const change = useAssetChange(asset.id);
  const accounts = useAccounts();
  const compliance = useComplianceOverview();
  const units = (compliance.data?.egsUnits ?? []).filter((unit) => unit.isActive);
  const [egsUnitId, setEgsUnitId] = useState("");
  const errorCode = fixedAssetErrorCode(change.error);
  const saleError = kind === "sell" && errorCode
    ? complianceIssueErrorKey(errorCode) ?? (i18n.exists(`sales.errors.${errorCode}`) ? `sales.errors.${errorCode}` : null)
    : null;
  const taxCodes = useTaxCodes(false);

  // Sales and usage happen on a day; every other change takes effect on the first of a month.
  const onADay = kind === "sell" || kind === "usage";
  const today = new Date();
  const [date, setDate] = useState<Date | null>(onADay ? today : new Date(today.getFullYear(), today.getMonth(), 1));
  const [amount, setAmount] = useState("");
  const [residual, setResidual] = useState("");
  const [months, setMonths] = useState<number | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [accountId, setAccountId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [taxCodeId, setTaxCodeId] = useState("");
  const [mode, setMode] = useState<"EXTEND" | "SPREAD">("EXTEND");

  const amountOk = DECIMAL.test(amount) && /[1-9]/.test(amount);
  const residualOk = residual === "" || DECIMAL.test(residual);

  const build = (day: string): AssetChange | null => {
    switch (kind) {
      case "sell":
        return customerId && taxCodeId && amountOk && !compliance.isFetching && (units.length < 2 || egsUnitId) ? { kind, body: { customerId, taxCodeId, price: amount, saleDate: day, ...(egsUnitId ? { egsUnitId } : {}) } } : null;
      case "additions":
        return amountOk && accountId ? { kind, body: { effectiveDate: day, amount, sourceAccountId: accountId, ...(months ? { remainingLifeMonths: months } : {}) } } : null;
      case "estimate":
        return residualOk && (months || residual) ? { kind, body: { effectiveDate: day, ...(months ? { remainingLifeMonths: months } : {}), ...(residual ? { residualValue: residual } : {}) } } : null;
      case "impairment":
        return amountOk ? { kind, body: { effectiveDate: day, amount } } : null;
      case "pause":
        return { kind, body: { effectiveDate: day } };
      case "resume":
        return { kind, body: { effectiveDate: day, mode } };
      case "split":
        return quantity ? { kind, body: { effectiveDate: day, quantity } } : null;
      case "usage":
        return amountOk ? { kind, body: { usageDate: day, units: amount } } : null;
    }
  };
  const request = date ? build(toDateOnlyIsoString(date)) : null;

  const dateLabel = kind === "sell" ? "fixedAssets.actions.saleDate" : kind === "usage" ? "fixedAssets.actions.usageDate" : "fixedAssets.actions.effectiveDate";
  const amountLabel = kind === "sell" ? "fixedAssets.actions.price" : kind === "usage" ? "fixedAssets.actions.units" : "fixedAssets.actions.amount";
  const accountOptions = (accounts.data ?? []).map((a) => ({ label: `${a.code} — ${localizedName(a, i18n.language)}`, value: a.id }));
  const taxOptions = (taxCodes.data ?? []).map((c) => ({ label: `${c.code} (${Number(c.rate)}%)`, value: c.id }));

  return (
    <Dialog header={t(TITLES[kind])} visible onHide={onHide} className="erp-dialog" modal style={{ width: "min(34rem, 96vw)" }}>
      <div className="erp-form">
        {kind === "sell" ? <p className="erp-field__hint">{t("fixedAssets.actions.sellHint")}</p> : null}
        <div className="erp-field">
          <label htmlFor="faChangeDate">{t(dateLabel)}</label>
          <Calendar inputId="faChangeDate" value={date} onChange={(e) => { setDate((e.value as Date | null) ?? null); change.reset(); }} view={onADay ? "date" : "month"} dateFormat={onADay ? "yy-mm-dd" : "yy-mm"} showIcon />
        </div>
        {kind === "sell" ? (
          <>
            <div className="erp-field">
              <label htmlFor="faCustomer">{t("fixedAssets.actions.customer")}</label>
              <PartyPicker excludeEmployees kind="CUSTOMER" inputId="faCustomer" value={customerId || null} onChange={(party) => { setCustomerId(party?.id ?? ""); change.reset(); }} />
            </div>
            <div className="erp-field">
              {units.length > 1 ? (
                <>
                  <label htmlFor="faUnit">{t("sales.invoices.egsUnit")}</label>
                  <Dropdown inputId="faUnit" value={egsUnitId || null} options={units.map((unit) => ({
                    value: unit.id, label: [unit.name, unit.branchName, t(`compliance.environment.${unit.environment}`)].filter(Boolean).join(" — "),
                  }))} onChange={(e) => { setEgsUnitId((e.value as string | null) ?? ""); change.reset(); }} />
                </>
              ) : null}
              {taxCodes.isError ? <Button text label={t("actions.retry")} onClick={() => void taxCodes.refetch()} /> : null}
              <label htmlFor="faTax">{t("fixedAssets.actions.taxCode")}</label>
              <Dropdown inputId="faTax" value={taxCodeId || null} options={taxOptions} onChange={(e) => setTaxCodeId((e.value as string | null) ?? "")} loading={taxCodes.isPending} />
            </div>
          </>
        ) : null}
        {kind === "sell" || kind === "additions" || kind === "impairment" || kind === "usage" ? (
          <div className="erp-field">
            <label htmlFor="faAmount">{t(amountLabel)}</label>
            <InputText id="faAmount" value={amount} onChange={(e) => { setAmount(e.target.value.trim()); change.reset(); }} inputMode="decimal" dir="ltr" />
          </div>
        ) : null}
        {kind === "additions" ? (
          <div className="erp-field">
            <label htmlFor="faPaidFrom">{t("fixedAssets.actions.paidFrom")}</label>
            <Dropdown inputId="faPaidFrom" value={accountId || null} options={accountOptions} onChange={(e) => setAccountId((e.value as string | null) ?? "")} filter loading={accounts.isPending} />
          </div>
        ) : null}
        {kind === "additions" || kind === "estimate" ? (
          <div className="erp-field">
            <label htmlFor="faMonths">{t("fixedAssets.actions.remainingMonths")}</label>
            <InputNumber inputId="faMonths" value={months} onValueChange={(e) => setMonths(e.value ?? null)} min={1} max={1200} useGrouping={false} />
          </div>
        ) : null}
        {kind === "estimate" ? (
          <div className="erp-field">
            <label htmlFor="faNewResidual">{t("fixedAssets.actions.residual")}</label>
            <InputText id="faNewResidual" value={residual} onChange={(e) => setResidual(e.target.value.trim())} inputMode="decimal" dir="ltr" />
          </div>
        ) : null}
        {kind === "resume" ? (
          <div className="erp-field">
            <label htmlFor="faMode">{t("fixedAssets.actions.mode")}</label>
            <Dropdown inputId="faMode" value={mode} options={(["EXTEND", "SPREAD"] as const).map((value) => ({ value, label: t(`fixedAssets.actions.${value}`) }))} onChange={(e) => setMode(e.value as "EXTEND" | "SPREAD")} />
          </div>
        ) : null}
        {kind === "split" ? (
          <div className="erp-field">
            <label htmlFor="faQty">{t("fixedAssets.actions.quantity")}</label>
            <InputNumber inputId="faQty" value={quantity} onValueChange={(e) => setQuantity(e.value ?? null)} min={1} max={Math.max(1, asset.quantity - 1)} useGrouping={false} />
          </div>
        ) : null}
        {change.isError ? <p className="erp-auth-card__error">{t(saleError ?? fixedAssetErrorKey(change.error))}</p> : null}
        <div className="erp-form__actions">
          <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
          <Button type="button" label={t(kind === "sell" ? "sales.invoices.submit" : "fixedAssets.actions.confirm")} icon="pi pi-check" disabled={!request} loading={change.isPending} onClick={() => request && change.mutate(request, { onSuccess: onHide })} />
        </div>
      </div>
    </Dialog>
  );
}
