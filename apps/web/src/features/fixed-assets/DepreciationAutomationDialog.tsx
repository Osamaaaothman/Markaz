import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputNumber } from "primereact/inputnumber";
import { InputSwitch } from "primereact/inputswitch";
import { InputText } from "primereact/inputtext";
import { fixedAssetErrorKey, useDepreciationAutomation, useSaveDepreciationSettings, type DepreciationSettings } from "./use-fixed-assets";
import { MONTH_KEYS } from "./DepreciationRunsPage";

// Turns the monthly job on or off and shows what it did, including the months it had to skip.
export function DepreciationAutomationDialog({ visible, onHide }: { visible: boolean; onHide: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const query = useDepreciationAutomation(visible);
  const save = useSaveDepreciationSettings();
  const [form, setForm] = useState<DepreciationSettings | null>(null);

  useEffect(() => {
    setForm(visible ? (query.data?.settings ?? null) : null);
  }, [visible, query.data]);

  const set = <K extends keyof DepreciationSettings>(key: K, value: DepreciationSettings[K]): void => {
    save.reset();
    setForm((f) => (f ? { ...f, [key]: value } : f));
  };

  return (
    <Dialog header={t("fixedAssets.automation.title")} visible={visible} onHide={onHide} className="erp-dialog" modal style={{ width: "min(36rem, 96vw)" }}>
      {query.isError ? <p className="erp-auth-card__error">{t("status.error")}</p> : null}
      {form ? (
        <form
          className="erp-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ ...form, notifyEmail: form.notifyEmail?.trim() || null }, { onSuccess: onHide });
          }}
        >
          <p className="erp-page__subtitle">{t("fixedAssets.automation.hint")}</p>
          <div className="erp-field erp-field--inline">
            <InputSwitch inputId="autoEnabled" checked={form.autoEnabled} onChange={(e) => set("autoEnabled", e.value)} />
            <label htmlFor="autoEnabled">{t("fixedAssets.automation.enabled")}</label>
          </div>
          <div className="erp-field">
            <label htmlFor="autoDay">{t("fixedAssets.automation.day")}</label>
            <InputNumber inputId="autoDay" value={form.dayOfMonth} min={1} max={28} onValueChange={(e) => set("dayOfMonth", e.value ?? 1)} />
          </div>
          <div className="erp-field">
            <label htmlFor="autoEmail">{t("fixedAssets.automation.email")}</label>
            <InputText id="autoEmail" type="email" dir="ltr" value={form.notifyEmail ?? ""} onChange={(e) => set("notifyEmail", e.target.value)} />
          </div>
          <div className="erp-field">
            <label htmlFor="autoLanguage">{t("fixedAssets.automation.language")}</label>
            <Dropdown inputId="autoLanguage" value={form.notifyLanguage} options={[{ label: "العربية", value: "ar" }, { label: "English", value: "en" }]} onChange={(e) => set("notifyLanguage", e.value === "en" ? "en" : "ar")} />
          </div>

          <h4 className="erp-form__section-title">{t("fixedAssets.automation.log")}</h4>
          {query.data && query.data.log.length > 0 ? (
            <ul className="fa-job-log">
              {query.data.log.map((entry) => (
                <li key={entry.id} className={entry.outcome === "POSTED" ? undefined : "fa-job-log__problem"}>
                  {t(`fixedAssets.months.${MONTH_KEYS[entry.periodMonth - 1]}`)} {entry.periodYear} — {t(`fixedAssets.automation.outcome.${entry.outcome}`)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="erp-page__subtitle">{t("fixedAssets.automation.logEmpty")}</p>
          )}

          {save.isError ? <p className="erp-auth-card__error">{t(fixedAssetErrorKey(save.error))}</p> : null}
          <div className="erp-form__actions">
            <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
            <Button type="submit" icon="pi pi-check" label={t("actions.save")} loading={save.isPending} />
          </div>
        </form>
      ) : null}
    </Dialog>
  );
}
