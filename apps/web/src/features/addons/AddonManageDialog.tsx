import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { Dialog } from "primereact/dialog";
import { TabPanel, TabView } from "primereact/tabview";
import { Tag } from "primereact/tag";
import { useFeedbackStore } from "../../shared/lib/feedback-store";
import { formatDateTime } from "../../shared/lib/format-date";
import { AddonFields } from "./AddonFields";
import { WebhookUrl } from "./WebhookUrl";
import { addonErrorKey, useActivity, useAddonAction, useGoLiveChecks, type Addon, type Connection, type Environment } from "./use-addons";

interface Props {
  readonly addon: Addon;
  readonly connection: Connection;
  readonly canManage: boolean;
  readonly onClose: () => void;
}

// Health, keys and the go-live checklist of one connection.
export function AddonManageDialog({ addon, connection, canManage, onClose }: Props): React.JSX.Element {
  const { t, i18n } = useTranslation("addons");
  const notify = useFeedbackStore((state) => state.notify);
  const action = useAddonAction<{ ok?: boolean } | undefined>();
  const activity = useActivity(connection.id);
  const checks = useGoLiveChecks(connection.id, addon.environments.includes("PRODUCTION"));
  const [environment, setEnvironment] = useState<Environment>(connection.environment);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  // After expiry history stays readable and nothing may reach the vendor.
  const editable = canManage && addon.state !== "READ_ONLY";
  const when = (value: string | null) => (value ? formatDateTime(value, i18n.language) : t("health.never"));

  const run = (method: "post" | "put" | "delete", suffix: string, body?: unknown, done?: () => void) =>
    action.mutate(
      { method, path: `connections/${connection.id}${suffix}`, body },
      {
        onSuccess: (result) => {
          const failed = result?.ok === false;
          notify({ severity: failed ? "error" : "success", key: failed ? "addons:connect.testFailed" : "addons:feedback.done" });
          done?.();
        },
        onError: (error) => notify({ severity: "error", key: addonErrorKey(error) }),
      },
    );

  const confirmThen = (messageKey: string, accept: () => void) =>
    confirmDialog({ header: t("confirm.title"), message: t(messageKey), accept, acceptLabel: t("actions.confirm"), rejectLabel: t("actions.cancel") });

  const allPassed = checks.data?.every((check) => check.passed) ?? false;

  return (
    <Dialog visible modal header={t(addon.nameKey)} className="addons-dialog addons-dialog--wide" onHide={onClose}>
      <ConfirmDialog />
      {connection.secretsUnreadable ? (
        <p className="erp-page__error" role="alert">
          {t("errors.SECRETS_UNREADABLE")}
        </p>
      ) : null}
      <TabView>
        <TabPanel header={t("tabs.health")}>
          <dl className="addons-facts">
            <dt>{t("health.lastSuccess")}</dt>
            <dd>{when(connection.lastSuccessAt)}</dd>
            <dt>{t("health.lastError")}</dt>
            <dd>
              {connection.lastErrorCode
                ? `${t(`vendorErrors.${connection.lastErrorCode}`, { defaultValue: t("errors.UNKNOWN") })} — ${when(connection.lastErrorAt)}`
                : t("health.none")}
            </dd>
            <dt>{t("inbound.title")}</dt>
            <dd>{t(`inbound.${connection.inboundMode}`)}</dd>
          </dl>
          {editable && addon.pollingSupported ? (
            <Button label={t("actions.syncNow")} icon="pi pi-refresh" outlined onClick={() => run("post", "/sync")} />
          ) : null}
          {activity.isError ? <p className="erp-page__error">{t("errors.UNKNOWN")}</p> : null}
          <h3 className="addons-heading">{t("health.syncRuns")}</h3>
          {activity.data?.runs.length ? (
            <ul className="addons-list">
              {activity.data.runs.map((item) => (
                <li key={item.startedAt}>
                  <Tag value={t(`status.${item.status}`)} severity={item.status === "FAILED" ? "danger" : "success"} />
                  <span>{when(item.startedAt)}</span>
                  <span>{t("health.items", { seen: item.itemsSeen, handled: item.itemsHandled })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="addons-muted">{t("health.noRuns")}</p>
          )}
          <h3 className="addons-heading">{t("health.events")}</h3>
          {activity.data?.events.length ? (
            <ul className="addons-list">
              {activity.data.events.map((event) => (
                <li key={event.id}>
                  <Tag value={t(`status.${event.status}`)} severity={event.status === "REJECTED" || event.status === "FAILED" ? "danger" : "info"} />
                  <span dir="ltr">{event.eventType ?? "—"}</span>
                  <span>{when(event.receivedAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="addons-muted">{t("health.noEvents")}</p>
          )}
        </TabPanel>

        <TabPanel header={t("tabs.keys")}>
          <div className="addons-stack">
            <div className="addons-actions addons-actions--start">
              {addon.environments.map((option) => (
                <Button
                  key={option}
                  label={t(`environment.${option}`)}
                  outlined={environment !== option}
                  size="small"
                  onClick={() => {
                    setEnvironment(option);
                    setSecrets({});
                  }}
                />
              ))}
            </div>
            <AddonFields
              fields={addon.credentialFields}
              values={secrets}
              hints={connection.secrets[environment]}
              onChange={(key, value) => setSecrets((now) => ({ ...now, [key]: value }))}
            />
            <p className="addons-muted">{t("health.lastTest", { when: when(connection.testedAt[environment]) })}</p>
            {editable ? (
              <div className="addons-actions">
                <Button
                  label={t("actions.saveKeys")}
                  disabled={!Object.values(secrets).some(Boolean)}
                  onClick={() => run("put", "/secrets", { environment, secrets }, () => setSecrets({}))}
                />
                <Button
                  label={t("actions.test")}
                  outlined
                  disabled={!connection.secrets[environment].some((item) => item.set)}
                  onClick={() => run("post", "/test", { environment })}
                />
              </div>
            ) : null}
            {connection.inboundMode === "WEBHOOK_AND_POLLING" && canManage ? (
              <>
                <WebhookUrl connectionId={connection.id} />
                {editable ? (
                  <Button label={t("actions.newWebhookUrl")} text onClick={() => confirmThen("confirm.newWebhookUrl", () => run("post", "/webhook-token"))} />
                ) : null}
              </>
            ) : null}
          </div>
        </TabPanel>

        {addon.environments.includes("PRODUCTION") ? (
          <TabPanel header={t("tabs.goLive")}>
            <div className="addons-stack">
              <ul className="addons-list">
                {checks.data?.map((check) => (
                  <li key={check.key}>
                    {check.kind === "manual" ? (
                      <Checkbox
                        inputId={`check-${check.key}`}
                        checked={check.passed}
                        disabled={!editable}
                        onChange={(event) => run("put", "/go-live/checks", { key: check.key, confirmed: Boolean(event.checked) })}
                      />
                    ) : (
                      <i className={check.passed ? "pi pi-check-circle addons-ok" : "pi pi-times-circle addons-bad"} aria-hidden="true" />
                    )}
                    <label htmlFor={`check-${check.key}`}>{t(check.labelKey)}</label>
                    <span className="mk-sr-only">{t(check.passed ? "goLive.passed" : "goLive.failed")}</span>
                  </li>
                ))}
              </ul>
              {editable ? (
                <div className="addons-actions">
                  {connection.environment === "PRODUCTION" ? (
                    <Button label={t("actions.backToSandbox")} outlined onClick={() => confirmThen("confirm.sandbox", () => run("post", "/sandbox"))} />
                  ) : (
                    <Button label={t("actions.goLive")} disabled={!allPassed} onClick={() => confirmThen("confirm.goLive", () => run("post", "/go-live"))} />
                  )}
                </div>
              ) : null}
            </div>
          </TabPanel>
        ) : null}
      </TabView>
      {canManage ? (
        <div className="addons-actions">
          <Button
            label={t("actions.disconnect")}
            severity="danger"
            text
            onClick={() => confirmThen("confirm.disconnect", () => run("delete", "", undefined, onClose))}
          />
        </div>
      ) : null}
    </Dialog>
  );
}
