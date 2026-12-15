import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { InputTextarea } from "primereact/inputtextarea";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useFeedbackStore } from "../../shared/lib/feedback-store";
import { formatDateTime } from "../../shared/lib/format-date";
import { EmptyState } from "../../shared/ui/EmptyState";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { AddonConnectDialog } from "./AddonConnectDialog";
import { AddonManageDialog } from "./AddonManageDialog";
import { addonErrorKey, useAddonAction, useAddonCatalog, type Addon } from "./use-addons";
import "./addons.css";

function cardState(addon: Addon): { key: string; severity: "success" | "warning" | "danger" | "info" | "secondary" } {
  const connection = addon.connections[0];
  if (addon.state === "NOT_ENTITLED") return { key: "notPurchased", severity: "secondary" };
  if (addon.state === "READ_ONLY") return { key: "readOnly", severity: "danger" };
  if (!connection) return { key: "notConnected", severity: "info" };
  if (connection.status === "DEGRADED") return { key: "degraded", severity: "danger" };
  if (connection.status !== "ACTIVE") return { key: "notTested", severity: "warning" };
  return connection.environment === "PRODUCTION" ? { key: "live", severity: "success" } : { key: "sandbox", severity: "warning" };
}

// Settings → Add-ons: one card per manifest the server reports, so a new add-on needs no change here.
export function AddonsPage(): React.JSX.Element {
  const { t, i18n } = useTranslation("addons");
  const { can } = usePermissions();
  const canManage = can("addon:manage");
  const catalog = useAddonCatalog();
  const notify = useFeedbackStore((state) => state.notify);
  const install = useAddonAction();
  const [license, setLicense] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [managing, setManaging] = useState<string | null>(null);

  if (catalog.isPending) return <PageSkeleton />;
  if (catalog.isError) {
    return (
      <div className="erp-page">
        <p className="erp-page__error">{t("errors.UNKNOWN")}</p>
        <button type="button" className="erp-button-link" onClick={() => void catalog.refetch()}>
          {t("actions.retry")}
        </button>
      </div>
    );
  }

  const { addons, platform } = catalog.data;
  const status = catalog.data.license.status;
  const connectTarget = addons.find((addon) => addon.key === connecting);
  const manageTarget = addons.find((addon) => addon.connections.some((connection) => connection.id === managing));
  const managedConnection = manageTarget?.connections.find((connection) => connection.id === managing);

  const installLicense = () =>
    install.mutate(
      { method: "put", path: "license", body: { document: license.trim() } },
      {
        onSuccess: () => {
          setLicense("");
          notify({ severity: "success", key: "addons:feedback.done" });
        },
        onError: (error) => notify({ severity: "error", key: addonErrorKey(error) }),
      },
    );

  return (
    <div className="erp-page">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("title")}</h1>
          <p className="erp-page__subtitle">{t("subtitle")}</p>
        </div>
      </div>

      {status === "INVALID" ? (
        <p className="addons-banner addons-banner--danger" role="alert">
          {t("license.status.INVALID")}
        </p>
      ) : null}
      {addons.length > 0 && !platform.encryptionReady ? (
        <p className="addons-banner addons-banner--danger" role="alert">
          {t("errors.ENCRYPTION_KEY_MISSING")}
        </p>
      ) : null}
      {addons.length > 0 && !platform.webhooksAvailable ? <p className="addons-banner">{t("inbound.noPublicUrl")}</p> : null}

      {addons.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="addons-grid">
          {addons.map((addon) => {
            const state = cardState(addon);
            const connection = addon.connections[0];
            const connectable = addon.state === "ACTIVE" || addon.state === "WARNING";
            return (
              <section key={addon.key} className="addons-card">
                <header>
                  <h2>
                    <i className="pi pi-credit-card" aria-hidden="true" />
                    {t(addon.nameKey)}
                  </h2>
                  <Tag value={t(`cardState.${state.key}`)} severity={state.severity === "secondary" ? "info" : state.severity} />
                </header>
                <p>{t(addon.descriptionKey)}</p>
                {addon.state === "WARNING" && addon.validUntil ? (
                  <p className="addons-bad">{t("license.expiring", { when: formatDateTime(addon.validUntil, i18n.language) })}</p>
                ) : null}
                <a href={addon.vendor.docsUrl} target="_blank" rel="noreferrer">
                  {t("vendorDocs", { vendor: addon.vendor.name })}
                </a>
                <div className="addons-actions">
                  {addon.state === "NOT_ENTITLED" ? <span className="addons-muted">{t("contactUs")}</span> : null}
                  {connection && addon.state !== "NOT_ENTITLED" ? (
                    <Button label={t("actions.manage")} outlined onClick={() => setManaging(connection.id)} />
                  ) : null}
                  {!connection && canManage && connectable ? (
                    <Button label={t("actions.connect")} disabled={!platform.encryptionReady} onClick={() => setConnecting(addon.key)} />
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {canManage ? (
        <details className="addons-license">
          <summary>{t("license.install")}</summary>
          <p className="addons-muted">{t(`license.status.${status}`)}</p>
          <InputTextarea dir="ltr" rows={4} aria-label={t("license.install")} value={license} onChange={(event) => setLicense(event.target.value)} />
          <Button label={t("license.save")} disabled={license.trim() === ""} loading={install.isPending} onClick={installLicense} />
        </details>
      ) : null}

      {connectTarget ? <AddonConnectDialog addon={connectTarget} webhooksAvailable={platform.webhooksAvailable} onClose={() => setConnecting(null)} /> : null}
      {manageTarget && managedConnection ? (
        <AddonManageDialog addon={manageTarget} connection={managedConnection} canManage={canManage} onClose={() => setManaging(null)} />
      ) : null}
    </div>
  );
}
