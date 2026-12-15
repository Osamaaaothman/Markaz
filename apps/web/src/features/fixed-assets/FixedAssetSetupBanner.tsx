import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { Message } from "primereact/message";
import { usePermissions } from "../../shared/auth/use-permissions";
import { localizedName } from "../../shared/lib/localized-name";
import { fixedAssetErrorKey, useApplyFixedAssetSetup, useFixedAssetReadiness, useFixedAssetSetupPlan, type ReadinessKey, type SetupPlan } from "./use-fixed-assets";
import "./fixed-assets.css";

// Where each missing item is fixed by hand, for someone who does not want the one-step setup.
const FIX_LINKS: Readonly<Record<ReadinessKey, string>> = {
  COST_ACCOUNTS: "/accounting/chart-of-accounts",
  CONTRA_ACCOUNTS: "/accounting/chart-of-accounts",
  EXPENSE_ACCOUNTS: "/accounting/chart-of-accounts",
  CATEGORY: "/fixed-assets/categories",
  FIXED_ASSET_DISPOSAL_LOSS: "/settings/account-mapping",
  FIXED_ASSET_DISPOSAL_GAIN: "/settings/account-mapping",
  FIXED_ASSET_SALE_CLEARING: "/settings/account-mapping",
  FIXED_ASSET_IMPAIRMENT_LOSS: "/settings/account-mapping",
  OPENING_BALANCE_EQUITY: "/settings/account-mapping",
};

// Says what is still missing before an asset can be registered, depreciated or disposed of, and offers to create it.
export function FixedAssetSetupBanner(): React.JSX.Element | null {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const readiness = useFixedAssetReadiness();
  const [open, setOpen] = useState(false);
  const canSetup = can("fixed_asset_category:manage") && can("account:create") && can("account_mapping:update");

  if (!open && readiness.isPending) return <progress className="fa-loading" aria-label={t("fixedAssets.setup.title")} />;
  if (!open && readiness.isError) return (
    <div className="fa-notice fa-notice--warning" role="alert">
      {t("fixedAssets.setup.loadFailed")}
      <Button size="small" text label={t("actions.retry")} onClick={() => void readiness.refetch()} />
    </div>
  );
  const missing = readiness.data?.items.filter((i) => !i.done) ?? [];
  if (missing.length === 0 && !open) return null;

  return (
    <>
      {missing.length > 0 ? (
        <div className="fa-notice fa-notice--warning" role="status">
          <i className="pi pi-exclamation-triangle" aria-hidden="true" />
          <div className="fa-setup">
            <div className="fa-setup__heading">
              <strong>{t("fixedAssets.setup.bannerTitle")}</strong>
              <span>{t("fixedAssets.setup.progress", { count: (readiness.data?.items.length ?? 0) - missing.length, total: readiness.data?.items.length })}</span>
            </div>
            <ul className="fa-setup__list">
              {missing.map((item) => (
                <li key={item.key}>
                  <span>{t(`fixedAssets.setup.missing.${item.key}`)}</span>
                  <button type="button" className="erp-button-link" onClick={() => void navigate(FIX_LINKS[item.key])}>
                    {t("fixedAssets.setup.fix")}
                  </button>
                </li>
              ))}
            </ul>
            {canSetup ? <Button type="button" size="small" icon="pi pi-cog" label={t("fixedAssets.setup.open")} onClick={() => setOpen(true)} /> : <small>{t("fixedAssets.setup.askAdmin")}</small>}
          </div>
        </div>
      ) : null}
      {open ? <SetupDialog onHide={() => setOpen(false)} /> : null}
    </>
  );
}

type Choice = Readonly<Record<string, { readonly include: boolean; readonly months: number | null }>>;

const initialChoice = (plan: SetupPlan): Choice =>
  Object.fromEntries(plan.classes.map((c) => [c.key, { include: !c.categoryExists, months: c.usefulLifeMonths }]));

function SetupDialog({ onHide }: { readonly onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const plan = useFixedAssetSetupPlan();
  const apply = useApplyFixedAssetSetup();
  const [choice, setChoice] = useState<Choice | null>(null);

  useEffect(() => {
    if (plan.data && choice === null) setChoice(initialChoice(plan.data));
  }, [plan.data, choice]);

  const submit = (): void => {
    if (!plan.data || !choice) return;
    const classes = plan.data.classes
      .filter((c) => !c.categoryExists && choice[c.key]?.include)
      .map((c) => {
        const months = choice[c.key]?.months;
        return { key: c.key, ...(c.isDepreciable && months ? { usefulLifeMonths: months } : {}) };
      });
    apply.mutate(classes, { onSuccess: onHide });
  };

  const actionLabel = (action: "CREATE" | "REUSE"): string => t(action === "CREATE" ? "fixedAssets.setup.willCreate" : "fixedAssets.setup.exists");

  return (
    <Dialog header={t("fixedAssets.setup.title")} visible onHide={onHide} modal className="erp-dialog" style={{ width: "min(46rem, 96vw)" }}>
      <div className="erp-form">
        <p className="erp-field__hint">{t("fixedAssets.setup.intro")}</p>
        <Message severity="info" text={t("fixedAssets.setup.lifeNotice")} />
        {plan.isPending ? <progress className="fa-loading" aria-label={t("fixedAssets.setup.title")} /> : null}
        {plan.isError ? <p role="alert" className="erp-auth-card__error">{t("status.error")} <Button text label={t("actions.retry")} onClick={() => void plan.refetch()} /></p> : null}
        {plan.data && choice ? (
          <>
            {plan.data.classes.map((c) => (
              <div key={c.key} className="fa-setup__class">
                <label className="coa-levels" htmlFor={`faSetup-${c.key}`}>
                  <Checkbox
                    inputId={`faSetup-${c.key}`}
                    checked={!c.categoryExists && (choice[c.key]?.include ?? false)}
                    disabled={c.categoryExists}
                    onChange={(e) => setChoice({ ...choice, [c.key]: { include: Boolean(e.checked), months: choice[c.key]?.months ?? null } })}
                  />
                  <strong>{localizedName(c, i18n.language)}</strong>
                  {c.categoryExists ? <small>{t("fixedAssets.setup.categoryExists")}</small> : null}
                </label>
                {!c.categoryExists && c.isDepreciable ? (
                  <label className="coa-levels" htmlFor={`faLife-${c.key}`}>
                    <span>{t("fixedAssets.categories.life")}</span>
                    <InputNumber
                      inputId={`faLife-${c.key}`}
                      value={choice[c.key]?.months ?? null}
                      min={1}
                      max={1200}
                      useGrouping={false}
                      dir="ltr"
                      disabled={!choice[c.key]?.include}
                      onValueChange={(e) => setChoice({ ...choice, [c.key]: { include: choice[c.key]?.include ?? false, months: e.value ?? null } })}
                    />
                  </label>
                ) : null}
                <ul className="fa-setup__list">
                  {c.accounts.map((a) => (
                    <li key={a.role}>
                      <span><span className="coa-code" dir="ltr">{a.code}</span> {localizedName(a, i18n.language)}</span>
                      <small>{actionLabel(a.action)}</small>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="fa-setup__class">
              <strong>{t("fixedAssets.setup.mappings")}</strong>
              <ul className="fa-setup__list">
                {plan.data.mappings.map((m) => (
                  <li key={m.key}>
                    <span>{t(`inventory.accountMapping.keys.${m.key}`, { defaultValue: localizedName(m, i18n.language) })}: <span className="coa-code" dir="ltr">{m.code}</span> {localizedName(m, i18n.language)}</span>
                    <small>{m.alreadyMapped ? t("fixedAssets.setup.mapped") : actionLabel(m.action)}</small>
                  </li>
                ))}
              </ul>
            </div>
          </>
        ) : null}
        {apply.isError ? <p className="erp-auth-card__error">{t(fixedAssetErrorKey(apply.error))}</p> : null}
        <div className="erp-form__actions">
          <Button type="button" text label={t("actions.cancel")} onClick={onHide} />
          <Button type="button" label={t("fixedAssets.setup.apply")} disabled={!choice || !plan.data || plan.isError || plan.data.classes.some((c) => c.isDepreciable && choice[c.key]?.include && !choice[c.key]?.months)} loading={apply.isPending} onClick={submit} />
        </div>
      </div>
    </Dialog>
  );
}
