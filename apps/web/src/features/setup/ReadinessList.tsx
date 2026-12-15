import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useReadiness, type ModuleReadiness } from "./use-setup";

function Rows({ modules }: { readonly modules: readonly ModuleReadiness[] }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <ul className="mk-checklist">
      {modules.map((m) => (
        <li key={m.module} className="mk-checklist__item">
          <i className={`pi ${m.ready ? "pi-check-circle" : "pi-circle"} mk-checklist__icon${m.ready ? " mk-checklist__icon--done" : ""}`} aria-hidden="true" />
          <div className="mk-checklist__text">
            <strong>{t(`setup.readiness.modules.${m.module}`)}</strong>
            {m.ready ? null : (
              <small>
                {[...m.missingRequirements.map((r) => t(`setup.readiness.requirements.${r}`)), ...m.missingMappings.map((k) => t(`inventory.accountMapping.keys.${k}`))].join(" · ")}
              </small>
            )}
          </div>
          <Tag value={t(m.ready ? "setup.readiness.ready" : "setup.readiness.notReady")} severity={m.ready ? "success" : "warning"} />
        </li>
      ))}
    </ul>
  );
}

export function ReadinessList(): React.JSX.Element | null {
  const { data } = useReadiness();
  return data ? <Rows modules={data.modules} /> : null;
}

// Dashboard: shown until every module is ready, and only to users who may see the account links.
export function ReadinessCard(): React.JSX.Element | null {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data } = useReadiness();
  if (!data || data.ready) return null;
  return (
    <section className="erp-card">
      <h2 className="erp-card__title">{t("setup.readiness.card")}</h2>
      <Rows modules={data.modules.filter((m) => !m.ready)} />
      <div className="erp-row-actions">
        <Button type="button" label={t("setup.readiness.open")} icon="pi pi-list-check" outlined onClick={() => void navigate("/setup")} />
      </div>
    </section>
  );
}
