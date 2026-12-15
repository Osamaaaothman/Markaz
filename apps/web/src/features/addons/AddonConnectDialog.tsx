import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { Dialog } from "primereact/dialog";
import { RadioButton } from "primereact/radiobutton";
import { AddonFields } from "./AddonFields";
import { WebhookUrl } from "./WebhookUrl";
import { addonErrorKey, useAddonAction, type Addon, type Connection, type InboundMode } from "./use-addons";

// Sandbox keys and consent first, then the test result and how events will arrive.
export function AddonConnectDialog({
  addon,
  webhooksAvailable,
  onClose,
}: {
  readonly addon: Addon;
  readonly webhooksAvailable: boolean;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("addons");
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [config, setConfig] = useState<Record<string, string>>({});
  const canWebhook = addon.webhookSupported && webhooksAvailable;
  const [inboundMode, setInboundMode] = useState<InboundMode>(canWebhook ? "WEBHOOK_AND_POLLING" : "POLLING_ONLY");
  const [accepted, setAccepted] = useState(false);
  const [created, setCreated] = useState<{ id: string; ok: boolean } | null>(null);
  const create = useAddonAction<Connection>();
  const test = useAddonAction<{ ok: boolean }>();

  const save = async () => {
    const filled = Object.fromEntries(Object.entries(config).filter(([, value]) => value !== ""));
    let id: string;
    try {
      const body = { addonKey: addon.key, secrets, config: filled, inboundMode, acceptDataSharing: accepted };
      id = (await create.mutateAsync({ method: "post", path: "connections", body })).id;
      setSecrets({});
    } catch {
      return; // Shown below from the mutation state.
    }
    // The connection exists now, so a failed test must not leave the user on the create form.
    try {
      const result = await test.mutateAsync({ method: "post", path: `connections/${id}/test`, body: { environment: "SANDBOX" } });
      setCreated({ id, ok: result.ok });
    } catch {
      setCreated({ id, ok: false });
    }
  };

  const complete = addon.credentialFields.every((field) => !field.required || secrets[field.key]);

  return (
    <Dialog visible modal header={t("connect.title", { name: t(addon.nameKey) })} className="addons-dialog" onHide={onClose}>
      {created === null ? (
        <div className="addons-stack">
          <p>{t(addon.environments.includes("PRODUCTION") ? "connect.sandboxFirst" : "gateway.notice")}</p>
          <AddonFields fields={addon.credentialFields} values={secrets} onChange={(key, value) => setSecrets((now) => ({ ...now, [key]: value }))} />
          <AddonFields fields={addon.configFields} values={config} onChange={(key, value) => setConfig((now) => ({ ...now, [key]: value }))} />
          {canWebhook ? (
            <fieldset className="addons-fieldset">
              <legend>{t("inbound.title")}</legend>
              {(["WEBHOOK_AND_POLLING", "POLLING_ONLY"] as const).map((mode) => (
                <label key={mode} className="addons-check">
                  <RadioButton checked={inboundMode === mode} onChange={() => setInboundMode(mode)} />
                  <span>{t(`inbound.${mode}`)}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <label className="addons-check">
            <Checkbox checked={accepted} onChange={(event) => setAccepted(Boolean(event.checked))} />
            <span>{t("connect.dataSharing", { vendor: addon.vendor.name })}</span>
          </label>
          {create.error ? (
            <p className="erp-page__error" role="alert">
              {t(addonErrorKey(create.error))}
            </p>
          ) : null}
          <div className="addons-actions">
            <Button label={t("actions.cancel")} text onClick={onClose} />
            <Button
              label={t("actions.saveAndTest")}
              disabled={!accepted || !complete}
              loading={create.isPending || test.isPending}
              onClick={() => void save()}
            />
          </div>
        </div>
      ) : (
        <div className="addons-stack">
          <p className={created.ok ? "addons-ok" : "erp-page__error"} role="status">
            {t(created.ok ? "connect.testOk" : "connect.testFailed")}
          </p>
          {inboundMode === "WEBHOOK_AND_POLLING" ? <WebhookUrl connectionId={created.id} /> : <p>{t("inbound.pollingOnlyNote")}</p>}
          {addon.requiredMappings.length > 0 ? <Link to="/settings/account-mapping">{t("connect.mappings")}</Link> : null}
          <div className="addons-actions">
            <Button label={t("actions.done")} onClick={onClose} />
          </div>
        </div>
      )}
    </Dialog>
  );
}
